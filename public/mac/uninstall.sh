#!/bin/bash
# Removes the Rally PTZ Mac helper installed by install.sh.
#   curl -fsSL https://rally-ptz-control.vercel.app/mac/uninstall.sh | bash
set -uo pipefail
LABEL="app.rallyptz.helper"
launchctl bootout "gui/$(id -u)/$LABEL" >/dev/null 2>&1 || true
rm -f "$HOME/Library/LaunchAgents/$LABEL.plist"
rm -rf "$HOME/Library/Application Support/RallyPTZ"
rm -f "$HOME/Library/Logs/RallyPTZHelper.log"
echo "Rally PTZ helper removed."
