#!/bin/bash
# Golden Snapshot kiosk launcher (macOS). Double-click to start; quit Chrome (Cmd+Q) to stop.
# print_server.py serves the app and prints PRINT jobs straight to the default printer (no print dialog).
# Its own Chrome profile, so it runs beside a normal Chrome window and keeps its own settings (localStorage).
cd "$(dirname "$0")" || exit 1

python3 print_server.py --port 5176 >/dev/null 2>&1 &
SERVER=$!
trap 'kill $SERVER 2>/dev/null' EXIT
sleep 1

"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" \
  --user-data-dir="$HOME/.golden-snapshot-kiosk" \
  --no-first-run --no-default-browser-check \
  --kiosk \
  --disable-pinch --overscroll-history-navigation=0 \
  --use-fake-ui-for-media-stream \
  http://localhost:5176
