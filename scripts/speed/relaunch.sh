#!/bin/zsh
# Relaunch a headless Chrome for Testing profile (no window, never takes focus) with a given extension build, for variant A/B runs.
#
#   scripts/speed/relaunch.sh --profile DIR --ext DIR|none [--port 9444] [--dry-run]
#
# It quits the Chrome that uses --profile (every window of THAT profile closes) and starts it again with
# --load-extension=<ext> (or without any extension for `none`) and CDP on --port. The login stays in the profile.
# Use it only on a profile you own. The shared logged-in test browser (CDP 9333) is relaunched by its coordinator,
# never by a measurement script: other agents test in it at the same time.
set -e
PROFILE= EXT= PORT=9444 DRY=
while [[ $# -gt 0 ]]; do
  case $1 in
    --profile) PROFILE=$2; shift 2;;
    --ext) EXT=$2; shift 2;;
    --port) PORT=$2; shift 2;;
    --dry-run) DRY=1; shift;;
    *) echo "unknown argument $1" >&2; exit 2;;
  esac
done
[[ -n $PROFILE && -n $EXT ]] || { echo "usage: $0 --profile DIR --ext DIR|none [--port N] [--dry-run]" >&2; exit 2; }
CFT=${CHROMIUM_PATH:-$(ls -d "$HOME"/Library/Caches/ms-playwright/chromium-*/chrome-mac*/"Google Chrome for Testing.app"/Contents/MacOS/"Google Chrome for Testing" 2>/dev/null | tail -1)}
ARGS=(--user-data-dir=$PROFILE --remote-debugging-port=$PORT --no-first-run --no-default-browser-check --mute-audio
      --autoplay-policy=no-user-gesture-required --disable-backgrounding-occluded-windows --disable-renderer-backgrounding
      --disable-background-timer-throttling --disable-features=DisableLoadExtensionCommandLineSwitch,CalculateNativeWinOcclusion
      --headless=new --window-size=1728,1000)
[[ $EXT != none ]] && ARGS+=(--load-extension=$EXT --disable-extensions-except=$EXT)
if [[ -n $DRY ]]; then print -r -- "$CFT" "${ARGS[@]}" about:blank; exit 0; fi
pkill -f "user-data-dir=$PROFILE" || true; sleep 2
nohup "$CFT" "${ARGS[@]}" about:blank > "$PROFILE.log" 2>&1 &
for i in {1..30}; do curl -s "localhost:$PORT/json/version" >/dev/null && break; sleep 0.5; done
curl -s "localhost:$PORT/json/version" | grep -o '"Browser": "[^"]*"'
