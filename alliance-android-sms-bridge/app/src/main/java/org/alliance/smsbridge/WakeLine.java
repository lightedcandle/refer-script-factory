package org.alliance.smsbridge;

import android.util.Log;

import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

import okhttp3.OkHttpClient;
import okhttp3.Request;
import okhttp3.Response;
import okhttp3.WebSocket;
import okhttp3.WebSocketListener;

import org.json.JSONObject;

/**
 * One quiet open line to Supabase Realtime, so the cloud can wake the phone
 * when a text is queued instead of the phone asking every 8 seconds (I83,
 * 2026-12-15: those questions were ~10,000 server-function calls a day).
 *
 * The line joins a public broadcast topic (the relay's /phone/realtime names
 * it) and calls {@link Listener#onWake()} on each "wake". The wake carries
 * nothing: the text itself still comes from /phone/next behind the token.
 *
 * {@link #isJoined()} is the relay's only question. While it is false the
 * relay checks every 8 seconds as before, so a dead line costs calls, never
 * a missed text. Repairs itself, waiting 5 s doubling to 60 s, whatever
 * broke it: the line dropping, the server refusing the join, or the join
 * going unanswered for 20 s. It never settles for the 8-second fallback.
 */
final class WakeLine {
    interface Listener {
        void onWake();
    }

    private static final String TAG = "AllianceWakeLine";
    private static final long HEARTBEAT_MS = 25000L;
    private static final long JOIN_TIMEOUT_MS = 20000L;

    private final String url;
    private final String apikey;
    private final String topic;
    private final String event;
    private final Listener listener;
    private final OkHttpClient client;
    private final AtomicInteger ref = new AtomicInteger(0);

    private volatile WebSocket socket;
    private volatile boolean joined;
    private volatile boolean stopped;
    private volatile String joinRef = "";
    private volatile long joinSentAt = 0L;
    private long backoffMs = 5000L;
    private Thread heartbeat;

    WakeLine(String url, String apikey, String topic, String event, Listener listener) {
        this.url = url;
        this.apikey = apikey;
        this.topic = "realtime:" + topic;
        this.event = event == null || event.isEmpty() ? "wake" : event;
        this.listener = listener;
        // pingInterval keeps the connection alive through home routers and
        // tells OkHttp quickly when it has quietly died.
        this.client = new OkHttpClient.Builder()
                .pingInterval(30, TimeUnit.SECONDS)
                .readTimeout(0, TimeUnit.MILLISECONDS)
                .build();
    }

    boolean isJoined() {
        return joined && !stopped;
    }

    synchronized void start() {
        stopped = false;
        connect();
        if (heartbeat == null || !heartbeat.isAlive()) {
            heartbeat = new Thread(this::beat, "alliance-wake-heartbeat");
            heartbeat.setDaemon(true);
            heartbeat.start();
        }
    }

    synchronized void stop() {
        stopped = true;
        joined = false;
        WebSocket current = socket;
        socket = null;
        if (current != null) current.close(1000, "stop");
        if (heartbeat != null) heartbeat.interrupt();
    }

    private void connect() {
        if (stopped) return;
        String full = url + (url.contains("?") ? "&" : "?") + "apikey=" + apikey + "&vsn=1.0.0";
        Request request = new Request.Builder().url(full).build();
        socket = client.newWebSocket(request, new WebSocketListener() {
            @Override
            public void onOpen(WebSocket webSocket, Response response) {
                join(webSocket);
            }

            @Override
            public void onMessage(WebSocket webSocket, String text) {
                handle(text);
            }

            @Override
            public void onClosed(WebSocket webSocket, int code, String reason) {
                lost(webSocket, "closed " + code);
            }

            @Override
            public void onFailure(WebSocket webSocket, Throwable t, Response response) {
                lost(webSocket, String.valueOf(t));
            }
        });
    }

    private void join(WebSocket webSocket) {
        try {
            joinRef = String.valueOf(ref.incrementAndGet());
            JSONObject config = new JSONObject()
                    .put("broadcast", new JSONObject().put("self", false).put("ack", false))
                    .put("presence", new JSONObject().put("key", ""))
                    .put("private", false);
            JSONObject message = new JSONObject()
                    .put("topic", topic)
                    .put("event", "phx_join")
                    .put("payload", new JSONObject().put("config", config).put("access_token", apikey))
                    .put("ref", joinRef)
                    .put("join_ref", joinRef);
            joinSentAt = System.currentTimeMillis();
            webSocket.send(message.toString());
        } catch (Exception error) {
            Log.w(TAG, "Join failed", error);
            webSocket.cancel(); // onFailure -> lost() -> try again
        }
    }

    void handle(String text) {
        try {
            JSONObject message = new JSONObject(text);
            String kind = message.optString("event");
            if ("phx_reply".equals(kind) && joinRef.equals(message.optString("ref"))) {
                String status = message.optJSONObject("payload") != null
                        ? message.optJSONObject("payload").optString("status") : "";
                joined = "ok".equals(status);
                joinSentAt = 0L;
                if (joined) {
                    backoffMs = 5000L;
                    Log.i(TAG, "Listening for wakes on " + topic);
                    // A text queued while the line was down is fetched now.
                    listener.onWake();
                } else {
                    // Refused: drop this line so lost() tries again with backoff,
                    // instead of sitting open and unjoined for good.
                    Log.w(TAG, "Join refused: " + text);
                    WebSocket current = socket;
                    if (current != null) current.cancel();
                }
                return;
            }
            if ("broadcast".equals(kind) && topic.equals(message.optString("topic"))) {
                JSONObject payload = message.optJSONObject("payload");
                if (payload != null && event.equals(payload.optString("event"))) listener.onWake();
                return;
            }
            if ("phx_error".equals(kind) || "phx_close".equals(kind)) {
                joined = false;
                WebSocket current = socket;
                if (current != null) current.cancel();
            }
        } catch (Exception error) {
            Log.w(TAG, "Unreadable message", error);
        }
    }

    private void lost(WebSocket webSocket, String why) {
        if (webSocket != socket) return;
        joined = false;
        if (stopped) return;
        Log.w(TAG, "Line lost (" + why + "); back in " + backoffMs + " ms");
        long wait = backoffMs;
        backoffMs = Math.min(60000L, backoffMs * 2);
        new Thread(() -> {
            try {
                Thread.sleep(wait);
            } catch (InterruptedException ignored) {
                return;
            }
            synchronized (WakeLine.this) {
                if (!stopped && socket == webSocket) connect();
            }
        }, "alliance-wake-reconnect").start();
    }

    private void beat() {
        while (!stopped) {
            try {
                Thread.sleep(HEARTBEAT_MS);
                WebSocket current = socket;
                long sent = joinSentAt;
                if (current != null && !joined && sent > 0
                        && System.currentTimeMillis() - sent > JOIN_TIMEOUT_MS) {
                    Log.w(TAG, "Join unanswered; starting the line again");
                    joinSentAt = 0L;
                    current.cancel(); // onFailure -> lost() -> try again
                    continue;
                }
                if (current != null) {
                    JSONObject message = new JSONObject()
                            .put("topic", "phoenix")
                            .put("event", "heartbeat")
                            .put("payload", new JSONObject())
                            .put("ref", String.valueOf(ref.incrementAndGet()));
                    current.send(message.toString());
                }
            } catch (InterruptedException ignored) {
                return;
            } catch (Exception error) {
                Log.w(TAG, "Heartbeat failed", error);
            }
        }
    }
}
