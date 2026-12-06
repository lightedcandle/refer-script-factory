#!/bin/bash
# Give the factory a heartbeat on a Mac. The macOS twin of
# engine/install-schedule.ps1 - read that file's header for why the heartbeat
# exists at all; nothing in the reasoning changed, only the operating system.
#
#   engine/install-schedule.sh                       install (or update) and load
#   engine/install-schedule.sh --dry-run             render and lint, touch nothing
#   engine/install-schedule.sh --uninstall           unload and remove
#   engine/install-schedule.sh --root <factory>      a factory other than this one
#   engine/install-schedule.sh --subject <repo>      primary subject (default: the factory)
#   engine/install-schedule.sh --report-subject <repo>   the repo with night-report.cjs
#                                                    (default: ~/dev/Telechurch-e2e-v2)
#   engine/install-schedule.sh --ecosystem-map <file>    (default: ~/dev/_mac/ecosystem-map.json)
#   engine/install-schedule.sh --keepalive-subject <repo>  the repo with keep-alive.cjs
#                                                    (default: ~/dev/Telechurch-e2e-v2)
#   engine/install-schedule.sh --confirm-windows-disabled  the operator's word that the
#                                                    Windows box's heartbeat is off
#   engine/install-schedule.sh --windows-host <ssh-host>   where to check it (default: msi)
#
# ONE ACTIVE HOST AT A TIME. com.refer.factory.schedule and
# com.refer.factory.keepalive are the Windows box's LivingFactory-Schedule and
# LivingFactory-KeepAlive. Both running would tick every station twice, on two
# machines, against the same repos. Without --confirm-windows-disabled those
# two are rendered and linted but NOT loaded, and the installer exits non-zero
# saying so. The board, the night report and the resume writer load either way.
# With the flag, each Windows twin is asked over ssh; the agent is loaded only
# if its twin is Disabled or does not exist. If ssh can't reach the box, it
# warns and continues, because the flag is the operator's word.
#
# WHICH FACTORY. With no --root, the factory is the checkout this script sits
# in, and that checkout must be the main checkout on branch main: a launchd
# agent outlives the session that installed it, and an agent pointed into a
# linked worktree or a feature branch keeps running that code after the
# worktree is gone or the branch has moved on. --root <path> is the explicit
# override.
#
# PLAN-MAC-HOST-001, 2026-12-05. Three launchd agents from the templates in
# engine/launchd/, each a twin of something the Windows box already runs:
#
#   com.refer.factory.schedule     LivingFactory-Schedule   every 5 minutes, engine/schedule.cjs
#   com.refer.factory.board        board-serve-check's job  serve-tracker.cjs on 47390, kept alive
#   com.refer.factory.nightreport  LivingFactory-NightReport  07:00 daily, night-report.cjs
#   com.refer.factory.keepalive    LivingFactory-KeepAlive  every 10 minutes, keep-alive.cjs --act
#                                                           then emergency-reboot.cjs --act
#   com.refer.factory.resume       sovereign-factory-resume.cmd  at logon, engine/factory-resume.cjs
#
# Machine-wide state - the reboot ledger and the resume marker - lives in
# ~/dev/_mac/state, named to every job by REFER_REBOOT_LEDGER and
# REFER_RESUME_MARKER. On Windows it lived under E:/SovereignNode/state;
# SovereignNode is retired and does not exist on the Mac, so the installer
# makes the folder rather than letting a station invent one.
#
# The templates carry __PLACEHOLDERS__; this fills them, lints the result with
# plutil, writes it to ~/Library/LaunchAgents and loads it with
# `launchctl bootstrap gui/<uid>`. Re-running it is how a job is CHANGED, not
# just created - the old copy is booted out first - which is the PowerShell
# installer's CREATE_OR_UPDATE, and the script-first rule: edit the template,
# run this once.
#
# It runs in the logged-in user's GUI domain on purpose, as the Windows task
# runs in the logged-on user's context: a LaunchDaemon would need root, and the
# factory's agents need the user's own claude sign-in and ~/.claude store.
#
# --dry-run is the only mode a session should use without the operator: it
# renders every template into a temporary directory, lints each one, prints
# them and the commands it WOULD run, and exits. Nothing under ~/Library is
# written and launchctl is never called.

set -euo pipefail
shopt -u patsub_replacement 2>/dev/null || true # bash 5.2 reads & in a replacement; 3.2 has no such option

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
FACTORY="$(cd "$HERE/.." && pwd)"
SUBJECT=""
REPORT_SUBJECT="$HOME/dev/Telechurch-e2e-v2"
ECOSYSTEM_MAP="$HOME/dev/_mac/ecosystem-map.json"
KEEPALIVE_SUBJECT="$HOME/dev/Telechurch-e2e-v2"
STATE_DIR="$HOME/dev/_mac/state"
DRY=0
UNINSTALL=0
ROOT_EXPLICIT=0
CONFIRM_WINDOWS_DISABLED=0
WINDOWS_HOST=msi

while [ $# -gt 0 ]; do
  case "$1" in
    --root) FACTORY="$(cd "${2:?--root needs a path}" && pwd)"; ROOT_EXPLICIT=1; shift 2 ;;
    --confirm-windows-disabled) CONFIRM_WINDOWS_DISABLED=1; shift ;;
    --windows-host) WINDOWS_HOST="${2:?--windows-host needs an ssh host}"; shift 2 ;;
    --subject) SUBJECT="${2:?--subject needs a path}"; shift 2 ;;
    --report-subject) REPORT_SUBJECT="${2:?--report-subject needs a path}"; shift 2 ;;
    --ecosystem-map) ECOSYSTEM_MAP="${2:?--ecosystem-map needs a path}"; shift 2 ;;
    --dry-run) DRY=1; shift ;;
    --uninstall) UNINSTALL=1; shift ;;
    --keepalive-subject) KEEPALIVE_SUBJECT="${2:?--keepalive-subject needs a path}"; shift 2 ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) echo "install-schedule: unknown argument $1" >&2; exit 2 ;;
  esac
done
SUBJECT="${SUBJECT:-$FACTORY}"

if [ "$(uname -s)" != "Darwin" ]; then
  echo "install-schedule: this is the macOS installer; on Windows run engine/install-schedule.ps1" >&2
  exit 2
fi

# shellcheck source=install-schedule.lib.sh
. "$HERE/install-schedule.lib.sh"

UID_="$(id -u)"
DOMAIN="gui/$UID_"
AGENTS="$HOME/Library/LaunchAgents"
LOGS="$HOME/Library/Logs/refer-factory"
TEMPLATES="$FACTORY/engine/launchd"
LABELS=(com.refer.factory.schedule com.refer.factory.board com.refer.factory.nightreport com.refer.factory.keepalive com.refer.factory.resume)

say() { printf '%s\n' "$*"; }
# Printed in dry-run, run otherwise. Arguments are quoted on the way out so the
# printed line is one a person could paste.
act() {
  if [ "$DRY" = 1 ]; then
    printf 'would run:'; printf ' %q' "$@"; printf '\n'
  else
    "$@"
  fi
}

# ---- uninstall ---------------------------------------------------------------
if [ "$UNINSTALL" = 1 ]; then
  for label in "${LABELS[@]}"; do
    if [ "$DRY" = 1 ] || launchctl print "$DOMAIN/$label" >/dev/null 2>&1; then
      act launchctl bootout "$DOMAIN/$label" || say "  $label: bootout reported an error (it may already be gone)"
    else
      say "  $label: not loaded"
    fi
    if [ -f "$AGENTS/$label.plist" ] || [ "$DRY" = 1 ]; then act rm -f "$AGENTS/$label.plist"; fi
  done
  if [ "$DRY" = 1 ]; then say "dry run: nothing was unloaded or removed"; else say "uninstalled"; fi
  exit 0
fi

# ---- which factory -----------------------------------------------------------
#
# See the header. The common git directory differs from the git directory only
# in a linked worktree; symbolic-ref fails on a detached HEAD.
if [ "$ROOT_EXPLICIT" = 0 ]; then
  GIT_DIR_="$(git -C "$FACTORY" rev-parse --path-format=absolute --git-dir 2>/dev/null || true)"
  GIT_COMMON_="$(git -C "$FACTORY" rev-parse --path-format=absolute --git-common-dir 2>/dev/null || true)"
  BRANCH_="$(git -C "$FACTORY" symbolic-ref --short -q HEAD 2>/dev/null || true)"
  NOT_HERE=""
  if [ -z "$GIT_DIR_" ]; then
    NOT_HERE="$FACTORY is not a git checkout (or git is not installed)"
  elif [ "$GIT_DIR_" != "$GIT_COMMON_" ]; then
    NOT_HERE="$FACTORY is a linked worktree of $(dirname "$GIT_COMMON_")"
  elif [ "$BRANCH_" != "main" ]; then
    NOT_HERE="$FACTORY is on ${BRANCH_:-a detached HEAD}, not main"
  fi
  if [ -n "$NOT_HERE" ]; then
    echo "install-schedule: REFUSED - $NOT_HERE." >&2
    echo "    launchd agents outlive this checkout; they must point at the main checkout on main." >&2
    echo "    Run the installer from there, or name the factory explicitly with --root <path>." >&2
    exit 2
  fi
fi

# ---- the guards that matter --------------------------------------------------
#
# The PowerShell installer's own reasoning: registering a job whose script is
# missing gives a heartbeat that fails every five minutes while the board still
# says ALIVE. Refusing costs nothing.
NODE="$(command -v node || true)"
[ -n "$NODE" ] || NODE=/opt/homebrew/bin/node
[ -x "$NODE" ] || { echo "install-schedule: no node at $NODE - install it or put it on PATH" >&2; exit 2; }
[ -f "$FACTORY/engine/schedule.cjs" ] || { echo "install-schedule: no engine at $FACTORY/engine/schedule.cjs - refusing to install a job that would fail every 5 minutes" >&2; exit 2; }
[ -f "$FACTORY/engine/factory-resume.cjs" ] || { echo "install-schedule: no resume writer at $FACTORY/engine/factory-resume.cjs" >&2; exit 2; }
[ -f "$FACTORY/engine/serve-tracker.cjs" ] || { echo "install-schedule: no board server at $FACTORY/engine/serve-tracker.cjs" >&2; exit 2; }
[ -d "$SUBJECT" ] || { echo "install-schedule: no subject at $SUBJECT - the engine resolves its subject from the working directory" >&2; exit 2; }
SUBJECT="$(cd "$SUBJECT" && pwd)"
[ -d "$TEMPLATES" ] || { echo "install-schedule: no templates at $TEMPLATES" >&2; exit 2; }
if [ ! -f "$ECOSYSTEM_MAP" ]; then
  # Not fatal: the engine ticks the primary subject and says "no ecosystem map
  # found, ticking this repo only" - but the fan-out to every other repo is off
  # until the file exists, and that should be said now rather than discovered.
  say "WARNING: no ecosystem map at $ECOSYSTEM_MAP - the schedule will tick $SUBJECT only, with no fan-out, until it exists"
fi

# XML-escaped, because a value lands inside <string>.
xml() { local v="$1"; v="${v//&/&amp;}"; v="${v//</&lt;}"; v="${v//>/&gt;}"; printf '%s' "$v"; }

render() {
  local src="$1" out
  out="$(cat "$src")"
  out="${out//__FACTORY__/$(xml "$FACTORY")}"
  out="${out//__SUBJECT__/$(xml "$SUBJECT")}"
  out="${out//__REPORT_SUBJECT__/$(xml "$REPORT_SUBJECT")}"
  out="${out//__ECOSYSTEM_MAP__/$(xml "$ECOSYSTEM_MAP")}"
  out="${out//__KEEPALIVE_SUBJECT__/$(xml "$KEEPALIVE_SUBJECT")}"
  out="${out//__KEEPALIVE_SH__/$(xml "$KEEPALIVE_SH")}"
  out="${out//__NODE__/$(xml "$NODE")}"
  out="${out//__HOME__/$(xml "$HOME")}"
  if printf '%s' "$out" | grep -q '__[A-Z_]*__'; then
    echo "install-schedule: $src still carries a placeholder after rendering: $(printf '%s' "$out" | grep -o '__[A-Z_]*__' | sort -u | tr '\n' ' ')" >&2
    return 1
  fi
  printf '%s\n' "$out"
}

# ---- the watchdog's command line, and whether its second stage is armed ----------
#
# Install-keep-alive.ps1's rule, kept exactly: the escalation is ARMED only when
# emergency-reboot.cjs itself answers --prove-ceiling with "CEILING-OK <n>h" and
# n is at least six. Anything else installs the first stage alone, because an
# escalation with no restart ceiling reboots forever when the cause survives the
# reboot. The probe writes nothing and arms nothing, so --dry-run asks it too.
q() { printf "'%s'" "$(printf '%s' "$1" | sed "s/'/'\\\\''/g")"; }
KEEPALIVE_SH=""
KEEPALIVE_ARMED=0
KEEPALIVE_WHY="not asked"
if [ -f "$KEEPALIVE_SUBJECT/tools/factory/keep-alive.cjs" ]; then
  KEEPALIVE_SUBJECT="$(cd "$KEEPALIVE_SUBJECT" && pwd)"
  KEEPALIVE_SH="$(q "$NODE") tools/factory/keep-alive.cjs --act"
  if [ -f "$KEEPALIVE_SUBJECT/tools/factory/emergency-reboot.cjs" ]; then
    CEILING_SAYS="$(cd "$KEEPALIVE_SUBJECT" && "$NODE" tools/factory/emergency-reboot.cjs --prove-ceiling 2>&1)" && CEILING_CODE=0 || CEILING_CODE=$?
    HOURS="$(printf '%s' "$CEILING_SAYS" | sed -n 's/.*CEILING-OK[[:space:]]*\([0-9.]*\)h.*/\1/p' | head -1)"
    if [ "$CEILING_CODE" = 0 ] && [ -n "$HOURS" ] && awk -v h="$HOURS" 'BEGIN { exit !(h >= 6) }'; then
      KEEPALIVE_ARMED=1
      KEEPALIVE_WHY="${HOURS}h, proven by the station itself"
      # ';' and not '&&': the Windows task runs its second action whatever the
      # first returned, and the escalation exists for exactly the runs where
      # the first stage did not work.
      KEEPALIVE_SH="$KEEPALIVE_SH; $(q "$NODE") tools/factory/emergency-reboot.cjs --act"
    elif [ -n "$HOURS" ]; then
      KEEPALIVE_WHY="the station reports a ${HOURS}h ceiling, under the six-hour floor"
    else
      KEEPALIVE_WHY="the station answered '${CEILING_SAYS:-nothing}' and exited $CEILING_CODE - it does not prove a ceiling"
    fi
  else
    KEEPALIVE_WHY="no tools/factory/emergency-reboot.cjs in $KEEPALIVE_SUBJECT"
  fi
fi

STAGE="$(mktemp -d "${TMPDIR:-/tmp}/refer-launchd.XXXXXX")"
trap 'rm -rf "$STAGE"' EXIT

say "factory         $FACTORY"
say "primary subject $SUBJECT"
say "report subject  $REPORT_SUBJECT"
say "ecosystem map   $ECOSYSTEM_MAP"
say "keep-alive in   $KEEPALIVE_SUBJECT"
say "state folder    $STATE_DIR"
say "node            $NODE"
say "domain          $DOMAIN"
[ "$DRY" = 1 ] && say "DRY RUN - rendering and linting only; nothing under ~/Library is written and launchctl is not called"
say ""

act mkdir -p "$AGENTS" "$LOGS" "$STATE_DIR"

# The Windows twin of each job that must run on one host only. See the header.
windows_twin() {
  case "$1" in
    com.refer.factory.schedule) echo LivingFactory-Schedule ;;
    com.refer.factory.keepalive) echo LivingFactory-KeepAlive ;;
    *) echo "" ;;
  esac
}

# Collected, never fatal mid-loop: one job that fails to load must not leave
# the jobs after it unloaded. Bash 3.2 with set -u cannot expand an empty
# array, so these are newline-separated strings.
FAILURES=""
REFUSED=""
fail() { say "$1: FAILED - $2"; FAILURES="${FAILURES}  $1: $2"$'\n'; }

installed=0
for label in "${LABELS[@]}"; do
  if [ "$label" = com.refer.factory.nightreport ] && [ ! -f "$REPORT_SUBJECT/tools/factory/night-report.cjs" ]; then
    # Exactly the PowerShell installer's rule: a repo without a night report
    # has no morning report, and an already installed one is left as it is.
    say "$label: no $REPORT_SUBJECT/tools/factory/night-report.cjs - not installed"
    continue
  fi
  if [ "$label" = com.refer.factory.keepalive ]; then
    if [ -z "$KEEPALIVE_SH" ]; then
      say "$label: no $KEEPALIVE_SUBJECT/tools/factory/keep-alive.cjs - not installed"
      continue
    fi
    if [ "$KEEPALIVE_ARMED" = 1 ]; then
      say "$label: second stage ARMED - ceiling $KEEPALIVE_WHY"
    else
      # The .ps1's shout, kept: a second stage quietly absent looks exactly like
      # a second stage quietly working.
      say "$label: REFUSED TO ARM THE SECOND STAGE - this Mac will not be restarted by the factory."
      say "    why: $KEEPALIVE_WHY"
      say "    The first stage is installed; only the restart is withheld. Sync the checkout and re-run to arm it."
    fi
  fi
  render "$TEMPLATES/$label.plist" > "$STAGE/$label.plist"
  plutil -lint "$STAGE/$label.plist" >/dev/null || { echo "install-schedule: $label renders to an invalid plist:" >&2; plutil -lint "$STAGE/$label.plist" >&2; exit 1; }
  if [ "$DRY" = 1 ]; then
    say "---- $AGENTS/$label.plist (lint OK) ----"
    cat "$STAGE/$label.plist"
    say "---- end $label ----"
  fi

  # One active host at a time. Rendered and linted above either way, so a
  # refusal never hides a broken template.
  TWIN="$(windows_twin "$label")"
  if [ -n "$TWIN" ]; then
    if [ "$CONFIRM_WINDOWS_DISABLED" = 0 ]; then
      say "$label: REFUSED TO LOAD - the Windows box's $TWIN may still be running, and one host at a time runs the heartbeat."
      say "    Disable $TWIN on the Windows box, then re-run with --confirm-windows-disabled."
      REFUSED="${REFUSED}  $label (twin of $TWIN): no --confirm-windows-disabled"$'\n'
      continue
    fi
    TWIN_SAYS="$(windows_task_state "$WINDOWS_HOST" "$TWIN")"
    TWIN_VERDICT="${TWIN_SAYS%%$'\t'*}"
    TWIN_DETAIL="${TWIN_SAYS#*$'\t'}"
    case "$TWIN_VERDICT" in
      disabled) say "$label: $WINDOWS_HOST reports $TWIN Disabled - this Mac takes it over" ;;
      absent) say "$label: $WINDOWS_HOST has no $TWIN task - this Mac takes it over" ;;
      unreachable)
        say "WARNING: $label: could not ask $WINDOWS_HOST about $TWIN ($TWIN_DETAIL)."
        say "    Continuing on the operator's --confirm-windows-disabled. If that box is up with $TWIN enabled, both machines now run it."
        ;;
      *)
        say "$label: REFUSED TO LOAD - $WINDOWS_HOST reports $TWIN as ${TWIN_DETAIL:-$TWIN_VERDICT}, not Disabled, despite --confirm-windows-disabled."
        say "    Disable it there (schtasks /change /tn $TWIN /disable) and re-run."
        REFUSED="${REFUSED}  $label (twin of $TWIN): $WINDOWS_HOST says ${TWIN_DETAIL:-$TWIN_VERDICT}"$'\n'
        continue
        ;;
    esac
  fi

  # Re-running is how a job is changed: out with the old copy, in with the new.
  # A bootout of a job that is not loaded fails, and that is not an error here.
  # launchd tears a job down AFTER bootout returns, so the bootstrap waits for
  # it to be gone and retries; see install-schedule.lib.sh.
  if [ "$DRY" = 1 ]; then
    act launchctl bootout "$DOMAIN/$label"
    act cp "$STAGE/$label.plist" "$AGENTS/$label.plist"
    act launchctl bootstrap "$DOMAIN" "$AGENTS/$label.plist"
  else
    launchctl bootout "$DOMAIN/$label" >/dev/null 2>&1 || true
    if ! launchd_wait_gone "$DOMAIN/$label"; then
      fail "$label" "still loaded ten seconds after bootout; the old copy was left running and not replaced"
      continue
    fi
    if ! cp "$STAGE/$label.plist" "$AGENTS/$label.plist"; then
      fail "$label" "could not write $AGENTS/$label.plist"
      continue
    fi
    if ! launchd_bootstrap "$DOMAIN" "$AGENTS/$label.plist" "$DOMAIN/$label"; then
      fail "$label" "launchctl bootstrap failed three times ($LAUNCHD_LAST_ERROR)"
      continue
    fi
  fi
  installed=$((installed + 1))
done

# Said at the end, after every other job has had its turn, and the exit
# status carries it: 1 for a job that failed to load, 3 for a refusal alone.
finish() {
  local code=0
  if [ -n "$REFUSED" ]; then
    say ""
    say "NOT LOADED - one active host at a time:"
    printf '%s' "$REFUSED"
    code=3
  fi
  if [ -n "$FAILURES" ]; then
    say ""
    say "FAILED TO LOAD:"
    printf '%s' "$FAILURES"
    code=1
  fi
  exit "$code"
}

say ""
if [ "$DRY" = 1 ]; then
  say "dry run: $installed job(s) rendered, linted and would be loaded; nothing was installed"
  finish
fi

# Read back, as the PowerShell installer reads the task back: a job that did
# not load is said out loud here, not discovered on the board tomorrow.
for label in "${LABELS[@]}"; do
  if launchctl print "$DOMAIN/$label" >/dev/null 2>&1; then
    say "$label: loaded - $(launchctl print "$DOMAIN/$label" | grep -m1 -E '^[[:space:]]*state = ' | sed 's/^[[:space:]]*//')"
  elif [ -f "$AGENTS/$label.plist" ]; then
    say "$label: NOT LOADED although $AGENTS/$label.plist exists - check $LOGS"
  fi
done
SLEEP="$(pmset -g | awk '$1 == "sleep" { print $2; exit }')"
if [ "${SLEEP:-x}" != "0" ]; then
  say ""
  say "NOTE: pmset says this Mac sleeps after ${SLEEP:-?} minute(s) idle. A sleeping Mac does not tick, and autonomy-check reports it."
  say "      Changing it is a system setting and the operator's call: sudo pmset -a sleep 0"
fi
finish
