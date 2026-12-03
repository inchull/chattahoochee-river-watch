#!/bin/sh
# Full-page-ish screenshot of a page under the test harness (frozen clock, fixture network).
#   tests/shot.sh <path-under-repo e.g. index.html?fx=chatt> <out.png> [height]
# Needs tests/serve.py running on port 8765.
TZ=America/New_York "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless=new --disable-gpu \
  --no-first-run --user-data-dir="$(mktemp -d)" --virtual-time-budget=20000 --hide-scrollbars \
  --window-size=420,${3:-5200} --screenshot="$2" "http://127.0.0.1:8765/__h/$1" 2>/dev/null
