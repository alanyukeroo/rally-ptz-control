#!/bin/bash
# Rally PTZ: one-time Mac helper setup.
#
#   curl -fsSL https://rally-ptz-control.vercel.app/mac/install.sh | bash
#
# Installs a small background helper that lets the Rally PTZ web app move the
# Logitech Rally camera (macOS doesn't give browsers access to its pan/tilt/zoom).
# It starts automatically at login and only listens on 127.0.0.1.
# Remove it with:  curl -fsSL https://rally-ptz-control.vercel.app/mac/uninstall.sh | bash
set -euo pipefail

BASE="${RALLY_PTZ_BASE:-https://rally-ptz-control.vercel.app}"
BASE="${BASE%/}"
LABEL="app.rallyptz.helper"
DIR="$HOME/Library/Application Support/RallyPTZ"
BIN="$DIR/rally-ptz-helper"
PLIST="$HOME/Library/LaunchAgents/$LABEL.plist"
LOG="$HOME/Library/Logs/RallyPTZHelper.log"
PORT=47800

say() { printf '\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\033[31m%s\033[0m\n' "$*" >&2; exit 1; }

[ "$(uname -s)" = "Darwin" ] || fail "This installer is for macOS only."

say "Rally PTZ: installing the Mac helper…"
mkdir -p "$DIR" "$HOME/Library/LaunchAgents" "$HOME/Library/Logs"

TMP="$(mktemp "$DIR/.download.XXXXXX")"
trap 'rm -f "$TMP"' EXIT
curl -fsSL "$BASE/mac/rally-ptz-helper" -o "$TMP" || fail "Download failed from $BASE"
EXPECTED="$(curl -fsSL "$BASE/mac/rally-ptz-helper.sha256" | tr -d '[:space:]')"
ACTUAL="$(shasum -a 256 "$TMP" | awk '{print $1}')"
[ -n "$EXPECTED" ] && [ "$EXPECTED" = "$ACTUAL" ] || fail "Checksum mismatch, not installing. Try again in a minute."
chmod 755 "$TMP"
xattr -c "$TMP" 2>/dev/null || true

# Stop a previous version before replacing it.
launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
mv -f "$TMP" "$BIN"
trap - EXIT

# Origins allowed besides localhost + the built-in Vercel site: the site this script came from.
cat > "$PLIST" <<PLIST_EOF
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key><string>$LABEL</string>
  <key>ProgramArguments</key>
  <array><string>$BIN</string></array>
  <key>EnvironmentVariables</key>
  <dict>
    <key>RALLY_PTZ_ORIGINS</key><string>$BASE</string>
    <key>PORT</key><string>$PORT</string>
  </dict>
  <key>RunAtLoad</key><true/>
  <key>KeepAlive</key><true/>
  <key>StandardOutPath</key><string>$LOG</string>
  <key>StandardErrorPath</key><string>$LOG</string>
</dict>
</plist>
PLIST_EOF

launchctl bootstrap "gui/$(id -u)" "$PLIST" || fail "Couldn't start the helper (launchctl). See $LOG"

for _ in 1 2 3 4 5 6 7 8 9 10; do
  if HEALTH="$(curl -fsS "http://127.0.0.1:$PORT/health" 2>/dev/null)"; then
    say "✅ Done. The Rally PTZ helper is running and starts automatically at login."
    case "$HEALTH" in
      *'"camera":true'*) echo "   Camera found. Go back to the browser tab: it connects by itself." ;;
      *) echo "   Rally camera not detected yet. Plug it in (with its power adapter); the page connects once it's found." ;;
    esac
    exit 0
  fi
  sleep 0.5
done
fail "The helper was installed but didn't answer on port $PORT. See $LOG"
