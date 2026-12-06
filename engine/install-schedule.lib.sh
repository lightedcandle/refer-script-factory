# Sourced by engine/install-schedule.sh; not run on its own. PLAN-MAC-HOST-001.
#
# The three things the installer does that depend on something outside it -
# launchd's timing and the Windows box's answer - kept here as functions so
# scripts/ci/launchd-dry-run.mjs can drive each one against a stand-in
# launchctl and a stand-in ssh. The installer itself is only ever run with
# --dry-run by a session; these functions are how its real path is proven
# without loading a job.
#
# Bash 3.2 (the /bin/bash every Mac ships): no associative arrays, no mapfile.

# launchd_wait_gone <domain/label> [tries]
#
# `launchctl bootout` returns before launchd has finished tearing the job down,
# and a bootstrap issued in that window fails with error 5 (Input/output
# error). So after a bootout the installer waits until `launchctl print` no
# longer finds the job: up to `tries` polls (default 20) of LAUNCHD_POLL_S
# seconds (default 0.5), about ten seconds. 0 = gone, 1 = still there.
launchd_wait_gone() {
  local target="$1" tries="${2:-20}" i=0
  while [ "$i" -lt "$tries" ]; do
    launchctl print "$target" >/dev/null 2>&1 || return 0
    sleep "${LAUNCHD_POLL_S:-0.5}"
    i=$((i + 1))
  done
  launchctl print "$target" >/dev/null 2>&1 || return 0
  return 1
}

# launchd_bootstrap <domain> <plist> <domain/label>
#
# Up to three attempts. Between attempts it waits for the job to be gone again
# and then LAUNCHD_RETRY_S seconds (default 2), since the usual cause of a
# failure here is a teardown still in flight. Each failed attempt is printed
# with launchctl's own words; the last one is left in LAUNCHD_LAST_ERROR.
# 0 = loaded, 1 = three failures.
launchd_bootstrap() {
  local domain="$1" plist="$2" target="$3" n=1 out
  LAUNCHD_LAST_ERROR=""
  while :; do
    if out="$(launchctl bootstrap "$domain" "$plist" 2>&1)"; then
      return 0
    fi
    LAUNCHD_LAST_ERROR="attempt $n of 3: $(printf '%s' "${out:-no output}" | tr '\n' ' ')"
    printf '    bootstrap %s\n' "$LAUNCHD_LAST_ERROR"
    [ "$n" -ge 3 ] && return 1
    n=$((n + 1))
    launchd_wait_gone "$target" || true
    sleep "${LAUNCHD_RETRY_S:-2}"
  done
}

# windows_task_state <ssh-host> <task-name>
#
# ONE ACTIVE HOST AT A TIME. The Windows box is the rollback path and keeps its
# Task Scheduler jobs; a Mac that loads the same heartbeat while those jobs are
# still enabled runs every station twice, on two machines, against the same
# repos. This asks the Windows box what its own twin of a job is doing:
#
#   ssh -o BatchMode=yes -o ConnectTimeout=5 <host> "schtasks /query /tn <task> /fo csv /nh"
#
# and prints one line, "<verdict><TAB><detail>":
#
#   disabled     every row's status is Disabled
#   absent       schtasks says the task does not exist
#   enabled      any other status (Ready, Running, Queued...) - the detail names it
#   unreachable  ssh itself failed (exit 255) or there is no ssh on this Mac
#   unknown      schtasks answered something this does not recognise
#
# The query is read-only. Nothing on the Windows box is changed from here:
# disabling its task is the operator's act, on that machine.
windows_task_state() {
  local host="$1" task="$2" out code statuses
  if ! command -v ssh >/dev/null 2>&1; then
    printf 'unreachable\tno ssh on this Mac\n'
    return 0
  fi
  out="$(ssh -o BatchMode=yes -o ConnectTimeout=5 "$host" "schtasks /query /tn $task /fo csv /nh" 2>&1 </dev/null)" && code=0 || code=$?
  out="$(printf '%s' "$out" | tr -d '\r')"
  if [ "$code" = 255 ]; then
    printf 'unreachable\t%s\n' "$(printf '%s' "${out:-ssh exited 255}" | head -1)"
    return 0
  fi
  if [ "$code" != 0 ]; then
    if printf '%s' "$out" | grep -qi 'cannot find'; then
      printf 'absent\t%s\n' "$(printf '%s' "$out" | head -1)"
    else
      printf 'unknown\texit %s: %s\n' "$code" "$(printf '%s' "$out" | head -1)"
    fi
    return 0
  fi
  # "\LivingFactory-Schedule","12/5/2026 6:30:00 PM","Running" - one row per
  # trigger, the status last. Every row must say Disabled.
  statuses="$(printf '%s\n' "$out" | awk -F'","' 'NF >= 3 { s = $NF; gsub(/"/, "", s); print s }' | sort -u | tr '\n' ' ')"
  statuses="${statuses% }"
  if [ "$statuses" = "Disabled" ]; then
    printf 'disabled\t%s\n' "$statuses"
  elif [ -n "$statuses" ]; then
    printf 'enabled\t%s\n' "$statuses"
  else
    printf 'unknown\t%s\n' "$(printf '%s' "${out:-no output}" | head -1)"
  fi
}
