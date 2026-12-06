#!/usr/bin/env bash
# BOARD SHORTCUT, ON A MAC - the twin of the MSI's desktop icon for the board.
#
# Makes ~/Applications/Factory Board.app: one click opens the board in its own
# window (Chrome --app, the same command platform.cjs openBoard uses), from
# the Dock, Launchpad or Spotlight. The window also opens by itself at logon
# (engine/factory-resume.cjs); this is for every other time - after closing it.
#
#   bash engine/board-shortcut.sh            make (or remake) the app
#   bash engine/board-shortcut.sh --dock     and put it in the Dock if it is not there
#   bash engine/board-shortcut.sh --remove   take the app (and its Dock tile) away
#
# A user-level app built by osacompile: no admin password, nothing in /Applications,
# and removing it is deleting one folder.
set -euo pipefail

PORT="${REFER_BOARD_PORT:-47390}"
URL="http://127.0.0.1:$PORT"
APP="$HOME/Applications/Factory Board.app"
DOCK=0
REMOVE=0
for a in "$@"; do
  case "$a" in
    --dock) DOCK=1 ;;
    --remove) REMOVE=1 ;;
    *) echo "board-shortcut: unknown option $a" >&2; exit 2 ;;
  esac
done

[ "$(uname -s)" = "Darwin" ] || { echo "board-shortcut: macOS only" >&2; exit 2; }

in_dock() { defaults read com.apple.dock persistent-apps 2>/dev/null | grep -q "Factory%20Board.app"; }

if [ "$REMOVE" = 1 ]; then
  rm -rf "$APP"
  if in_dock; then
    echo "board-shortcut: the Dock tile stays until you drag it off - removing Dock entries by script rewrites the whole Dock"
  fi
  echo "board-shortcut: removed $APP"
  exit 0
fi

# Chrome if it is there (an app window with no tabs), else the default browser -
# the same fallback as platform.cjs boardOpenCommand.
if [ -d "/Applications/Google Chrome.app" ] || [ -d "$HOME/Applications/Google Chrome.app" ]; then
  CMD="/usr/bin/open -na 'Google Chrome' --args --app=$URL"
else
  CMD="/usr/bin/open $URL"
fi

mkdir -p "$HOME/Applications"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
printf 'do shell script "%s"\n' "$CMD" > "$TMP/board.applescript"
rm -rf "$APP"
osacompile -o "$APP" "$TMP/board.applescript"
echo "board-shortcut: made $APP (opens $URL)"

if [ "$DOCK" = 1 ]; then
  if in_dock; then
    echo "board-shortcut: already in the Dock"
  else
    defaults write com.apple.dock persistent-apps -array-add \
      "<dict><key>tile-data</key><dict><key>file-data</key><dict><key>_CFURLString</key><string>file://${APP// /%20}/</string><key>_CFURLStringType</key><integer>15</integer></dict></dict></dict>"
    killall Dock
    echo "board-shortcut: added to the Dock"
  fi
fi
