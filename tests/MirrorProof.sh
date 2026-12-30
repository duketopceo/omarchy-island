#!/usr/bin/env bash
# Isolated headless proof for MirrorPage.
#   tests/MirrorProof.sh live
#   tests/MirrorProof.sh busy
#   tests/MirrorProof.sh unavailable-empty
#   tests/MirrorProof.sh unavailable-mapping
# Starts its own headless Sway and Quickshell under a private XDG_RUNTIME_DIR;
# never touches the live shell, live config, or non-owned PIDs. Uses the
# default Qt Quick backend (no QT_QUICK_BACKEND override).
set -u

MODE="${1:-live}"
case "$MODE" in
  live|busy|unavailable-empty|unavailable-mapping) ;;
  *) echo "usage: $0 live|busy|unavailable-empty|unavailable-mapping" >&2; exit 2 ;;
esac

REPO="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
OUT="${MIRROR_PROOF_OUT:-/tmp/island-u9-proof}"
mkdir -p "$OUT"
RUN="$(mktemp -d /tmp/island-u9-run.XXXXXX)"
RUNTIME="$RUN/runtime"
mkdir -p "$RUNTIME"
chmod 700 "$RUNTIME"

QS_LOG="$OUT/${MODE}.qs.log"
SWAY_LOG="$OUT/${MODE}.sway.log"
SHOT="$OUT/${MODE}.png"
SWAY_CONF="$RUN/sway.conf"
BASE_PATH="/usr/local/bin:/usr/bin:/bin:/usr/sbin"
QS_PATH="$BASE_PATH"

if [ "$MODE" = "unavailable-empty" ] || [ "$MODE" = "unavailable-mapping" ]; then
  mkdir -p "$RUN/bin"
  if [ "$MODE" = "unavailable-empty" ]; then
    printf '#!/bin/sh\nexit 0\n' > "$RUN/bin/omarchy-capture-webcam-list"
  else
    printf '#!/bin/sh\nprintf "/dev/video999  Missing Camera\\n"\nexit 0\n' > "$RUN/bin/omarchy-capture-webcam-list"
  fi
  chmod +x "$RUN/bin/omarchy-capture-webcam-list"
  QS_PATH="$RUN/bin:$BASE_PATH"
fi

printf 'output * bg #000000 solid_color\n' > "$SWAY_CONF"
mkdir -p "$RUN/config"
cp -R /usr/share/omarchy/shell/Commons "$RUN/config/Commons"
for f in MirrorPage.qml CameraSource.qml Camera.js Layout.js DnButton.qml Face.qml Icon.qml Icons.js; do
  cp "$REPO/$f" "$RUN/config/$f"
done
sed '/^import "\.\."$/d' "$REPO/tests/MirrorProofShell.qml" > "$RUN/config/MirrorProofShell.qml"
: > "$QS_LOG"
: > "$SWAY_LOG"
rm -f "$SHOT" "$OUT/${MODE}-release.raw" "$OUT/${MODE}-final.raw"
[ "$MODE" = "live" ] && rm -f "$OUT/live-mirror-off.png"

FAILED=0
SPID=""
QPID=""
HOLDPID=""
cleanup() {
  if [ -n "$HOLDPID" ] && kill -0 "$HOLDPID" 2>/dev/null; then
    kill "$HOLDPID" 2>/dev/null
    wait "$HOLDPID" 2>/dev/null
  fi
  if [ -n "$QPID" ] && kill -0 "$QPID" 2>/dev/null; then
    kill "$QPID" 2>/dev/null
    wait "$QPID" 2>/dev/null
  fi
  if [ -n "$SPID" ] && kill -0 "$SPID" 2>/dev/null; then
    kill "$SPID" 2>/dev/null
    wait "$SPID" 2>/dev/null
  fi
  rm -rf "$RUN"
}
trap cleanup EXIT

fail() {
  echo "CHECK FAIL: $*" >&2
  FAILED=1
}

wait_log() {
  local pattern="$1"
  local tries="${2:-200}"
  for _ in $(seq 1 "$tries"); do
    if grep -Fq "$pattern" "$QS_LOG" 2>/dev/null; then
      return 0
    fi
    sleep 0.05
  done
  return 1
}

fuser_snapshot() {
  local dest="$1"
  fuser -v /dev/video0 >"$dest" 2>&1 || true
  if fuser /dev/video0 >/dev/null 2>&1; then
    fail "a process still holds /dev/video0 ($dest)"
  fi
}

v4l2_capture() {
  local dest="$1"
  local log="$OUT/${MODE}-v4l2.log"
  timeout 8s v4l2-ctl --device /dev/video0 --stream-mmap --stream-count=3 --stream-to="$dest" >"$log" 2>&1
  local rc=$?
  if [ "$rc" -ne 0 ]; then
    fail "v4l2 capture failed rc=$rc dest=$dest log=$log"
  fi
  if [ ! -s "$dest" ]; then
    fail "v4l2 capture produced no bytes dest=$dest"
  fi
  echo "V4L2 capture dest=$dest rc=$rc bytes=$(stat -c %s "$dest" 2>/dev/null || echo missing)"
}

env -i HOME="$HOME" PATH="$BASE_PATH" XDG_RUNTIME_DIR="$RUNTIME" \
  WLR_BACKENDS=headless WLR_LIBINPUT_NO_DEVICES=1 WLR_RENDERER=pixman LIBGL_ALWAYS_SOFTWARE=1 \
  sway -c "$SWAY_CONF" >"$SWAY_LOG" 2>&1 &
SPID=$!

for _ in $(seq 1 50); do
  [ -S "$RUNTIME/wayland-1" ] && break
  sleep 0.1
done
if [ ! -S "$RUNTIME/wayland-1" ]; then
  echo "sway did not create a wayland socket" >&2
  cat "$SWAY_LOG" >&2
  exit 1
fi
echo "Sway pid=$SPID runtime=$RUNTIME"
echo "Pre-proof fuser /dev/video0:"
fuser_snapshot "$OUT/${MODE}-pre-fuser.txt"

if [ "$MODE" = "busy" ]; then
  v4l2-ctl --device /dev/video0 --stream-mmap --stream-to=/dev/null >"$OUT/busy-holder.log" 2>&1 &
  HOLDPID=$!
  sleep 0.6
  if ! kill -0 "$HOLDPID" 2>/dev/null; then
    fail "busy holder v4l2-ctl exited early"
    cat "$OUT/busy-holder.log" >&2
    exit 1
  fi
  echo "Busy holder pid=$HOLDPID holding /dev/video0"
  fuser -v /dev/video0 2>&1 || true
fi

QMODE="unavailable"
[ "$MODE" = "live" ] && QMODE="live"
[ "$MODE" = "busy" ] && QMODE="busy"

env -i HOME="$HOME" PATH="$QS_PATH" XDG_RUNTIME_DIR="$RUNTIME" WAYLAND_DISPLAY=wayland-1 \
  QT_QPA_PLATFORM=wayland PROOF_MODE="$QMODE" \
  qs -p "$RUN/config/MirrorProofShell.qml" --no-color >"$QS_LOG" 2>&1 &
QPID=$!
echo "Quickshell pid=$QPID mode=$MODE"

if ! wait_log "PROOF boot" 200; then
  echo "Quickshell did not boot" >&2
  cat "$QS_LOG" >&2
  cat "$SWAY_LOG" >&2
  exit 1
fi
if ! grep -Fq "phase=off hasCapture=false active=false" "$QS_LOG"; then
  fail "page was not off/inactive at load"
fi

if ! wait_log "PROOF entered" 100; then
  fail "page never entered active state"
fi

if [ "$MODE" = "live" ]; then
  if ! wait_log "PROOF LIVE" 500; then
    fail "live preview never produced frames"
    cat "$QS_LOG" >&2
    exit 1
  fi
  sleep 0.25
  env -i HOME="$HOME" PATH="$BASE_PATH" XDG_RUNTIME_DIR="$RUNTIME" WAYLAND_DISPLAY=wayland-1 \
    grim "$SHOT"
  echo "Grim live screenshot=$SHOT bytes=$(stat -c %s "$SHOT" 2>/dev/null || echo missing)"

  wait_log "PROOF MIRROR_OFF" 200 || fail "mirror off transition missing"
  sleep 0.25
  env -i HOME="$HOME" PATH="$BASE_PATH" XDG_RUNTIME_DIR="$RUNTIME" WAYLAND_DISPLAY=wayland-1 \
    grim "$OUT/live-mirror-off.png"
  echo "Grim mirror-off screenshot=$OUT/live-mirror-off.png bytes=$(stat -c %s "$OUT/live-mirror-off.png" 2>/dev/null || echo missing)"
  wait_log "PROOF MIRROR_ON" 200 || fail "mirror on transition missing"
  wait_log "PROOF CLOSED" 300 || fail "close transition missing"
  sleep 0.35
  echo "Fuser after close:"
  fuser_snapshot "$OUT/live-close-fuser.txt"
  v4l2_capture "$OUT/live-release.raw"

  if ! wait_log "PROOF REOPEN_LIVE" 500; then
    fail "reopen never produced frames"
    cat "$QS_LOG" >&2
  fi
  wait_log "PROOF FULLSCREEN" 200 || fail "fullscreen transition missing"
  sleep 0.35
  echo "Fuser during fullscreen:"
  fuser_snapshot "$OUT/live-fullscreen-fuser.txt"
  wait_log "PROOF FULLSCREEN_CHECK" 200 || fail "fullscreen check missing"
  if ! grep -Fq "PROOF FULLSCREEN_CHECK phase=paused hasCapture=false" "$QS_LOG"; then
    fail "fullscreen did not release capture"
  fi
  if ! wait_log "PROOF FULLSCREEN_RESUME" 500; then
    fail "fullscreen resume never produced frames"
  fi
  wait_log "PROOF HIDDEN" 200 || fail "hide transition missing"
  sleep 0.35
  echo "Fuser while hidden:"
  fuser_snapshot "$OUT/live-hidden-fuser.txt"
  wait_log "PROOF HIDDEN_CHECK" 200 || fail "hide check missing"
  if ! grep -Fq "PROOF HIDDEN_CHECK phase=off hasCapture=false" "$QS_LOG"; then
    fail "hide did not release capture"
  fi
  if ! wait_log "PROOF SHOWN_RESUME" 500; then
    fail "show resume never produced frames"
  fi
  wait_log "PROOF CLOSE2" 200 || fail "second close missing"
  wait_log "PROOF DONE" 100 || fail "proof did not finish"

  for _ in $(seq 1 100); do
    kill -0 "$QPID" 2>/dev/null || break
    sleep 0.05
  done
  if kill -0 "$QPID" 2>/dev/null; then
    fail "Quickshell did not exit after proof"
    kill "$QPID" 2>/dev/null
  fi
  wait "$QPID" 2>/dev/null
  QRC=$?
  QPID=""
  echo "Quickshell exit=$QRC"
  echo "Fuser after exit:"
  fuser_snapshot "$OUT/live-final-fuser.txt"
  v4l2_capture "$OUT/live-final.raw"

  grep -Fq "input=/dev/video0" "$QS_LOG" || fail "selected input id missing from proof log"
  if ! grep -Fq "PROOF MIRROR_OFF" "$QS_LOG" || ! grep -Fq "PROOF MIRROR_ON" "$QS_LOG"; then
    fail "mirror toggles missing"
  fi
  grep -Fq "PROOF REOPEN_LIVE" "$QS_LOG" || fail "reopen marker missing"
  grep -Fq "PROOF SHOWN_RESUME" "$QS_LOG" || fail "show resume marker missing"

  if ! python3 - "$SHOT" <<'PY'
import sys
from pathlib import Path
from PIL import Image
p = Path(sys.argv[1])
if not p.exists():
    print("live.png missing")
    sys.exit(1)
im = Image.open(p).convert("RGB")
w, h = im.size
# Page sits at (24,24), preview box starts at y=24+28+8=60, inset 1 px.
box = (25, 61, 615, 331)
crop = im.crop(box)
colors = crop.getcolors(maxcolors=10_000_000) or []
nonblack = sum(n for n, c in colors if c != (0, 0, 0))
print(f"live.png size={im.size} bytes={p.stat().st_size} preview_colors={len(colors)} preview_nonblack={nonblack}")
if len(colors) < 1000 or nonblack < 50000:
    print("live preview did not render real frames")
    sys.exit(1)
PY
  then
    fail "live screenshot did not show video frames"
  fi

  grep -F "PROOF LIVE" "$QS_LOG" || true
  grep -F "PROOF MIRROR_" "$QS_LOG" || true
  grep -F "PROOF FULLSCREEN" "$QS_LOG" || true
  grep -F "PROOF HIDDEN" "$QS_LOG" || true
  grep -F "PROOF REOPEN_LIVE" "$QS_LOG" || true
  grep -F "PROOF SHOWN_RESUME" "$QS_LOG" || true
elif [ "$MODE" = "busy" ]; then
  if ! wait_log "PROOF BUSY_RESULT" 500; then
    fail "busy state never appeared"
    cat "$QS_LOG" >&2
    exit 1
  fi
  grep -F "PROOF BUSY_RESULT" "$QS_LOG" || true
  if ! grep -Fq "phase=busy" "$QS_LOG"; then
    fail "busy device did not map to busy phase"
  fi
  if ! grep -Fq "hasCapture=false" "$QS_LOG"; then
    fail "busy device left capture marked active"
  fi
  if ! grep -Fq "frames=0" "$QS_LOG"; then
    fail "busy device delivered frames"
  fi
  if ! kill -0 "$HOLDPID" 2>/dev/null; then
    fail "busy holder exited before proof ended"
  fi
  fuser -v /dev/video0 >"$OUT/busy-fuser.txt" 2>&1 || true
  sleep 0.25
  env -i HOME="$HOME" PATH="$BASE_PATH" XDG_RUNTIME_DIR="$RUNTIME" WAYLAND_DISPLAY=wayland-1 \
    grim "$OUT/busy.png"
  echo "Grim busy screenshot=$OUT/busy.png bytes=$(stat -c %s "$OUT/busy.png" 2>/dev/null || echo missing)"
  if ! python3 - "$OUT/busy.png" <<'PY'
import sys
from pathlib import Path
from PIL import Image
p = Path(sys.argv[1])
if not p.exists():
    print("busy.png missing")
    sys.exit(1)
im = Image.open(p).convert("RGB")
box = (25, 61, 615, 331)
colors = im.crop(box).getcolors(maxcolors=10_000_000) or []
nonblack = sum(n for n, c in colors if c != (0, 0, 0))
print(f"busy.png size={im.size} bytes={p.stat().st_size} preview_colors={len(colors)} preview_nonblack={nonblack}")
if nonblack < 500 or len(colors) > 300:
    print("busy screenshot unexpected content")
    sys.exit(1)
PY
  then
    fail "busy screenshot check failed"
  fi
  wait_log "PROOF DONE" 200 || fail "busy proof did not finish"
  for _ in $(seq 1 100); do
    kill -0 "$QPID" 2>/dev/null || break
    sleep 0.05
  done
  if kill -0 "$QPID" 2>/dev/null; then
    fail "Quickshell did not exit after busy proof"
    kill "$QPID" 2>/dev/null
  fi
  wait "$QPID" 2>/dev/null
  QPID=""
  kill "$HOLDPID" 2>/dev/null
  wait "$HOLDPID" 2>/dev/null
  HOLDPID=""
  sleep 0.2
  echo "Fuser after busy proof and holder stop:"
  fuser_snapshot "$OUT/busy-final-fuser.txt"
else
  if ! wait_log "PROOF UNAVAILABLE" 300; then
    fail "unavailable state never appeared"
    cat "$QS_LOG" >&2
    exit 1
  fi
  if ! grep -Fq "hasCapture=false frames=0" "$QS_LOG"; then
    fail "unavailable state created a capture"
  fi
  fuser_snapshot "$OUT/${MODE}-fuser.txt"
  sleep 0.25
  env -i HOME="$HOME" PATH="$BASE_PATH" XDG_RUNTIME_DIR="$RUNTIME" WAYLAND_DISPLAY=wayland-1 \
    grim "$SHOT"
  echo "Grim unavailable screenshot=$SHOT bytes=$(stat -c %s "$SHOT" 2>/dev/null || echo missing)"
  wait_log "PROOF DONE" 200 || fail "unavailable proof did not finish"
  for _ in $(seq 1 100); do
    kill -0 "$QPID" 2>/dev/null || break
    sleep 0.05
  done
  if kill -0 "$QPID" 2>/dev/null; then
    fail "Quickshell did not exit after unavailable proof"
    kill "$QPID" 2>/dev/null
  fi
  wait "$QPID" 2>/dev/null
  QPID=""
  if [ "$MODE" = "unavailable-empty" ]; then
    grep -Fq "title=Camera unavailable hint=No camera is available on this device." "$QS_LOG" || fail "empty-list message mismatch"
  else
    grep -Fq "hint=/dev/video999 is listed but not available to the preview backend." "$QS_LOG" || fail "mapping message mismatch"
  fi
  if ! python3 - "$SHOT" <<'PY'
import sys
from pathlib import Path
from PIL import Image
p = Path(sys.argv[1])
if not p.exists():
    print("unavailable.png missing")
    sys.exit(1)
im = Image.open(p).convert("RGB")
box = (25, 61, 615, 331)
colors = im.crop(box).getcolors(maxcolors=10_000_000) or []
nonblack = sum(n for n, c in colors if c != (0, 0, 0))
print(f"unavailable.png size={im.size} bytes={p.stat().st_size} preview_colors={len(colors)} preview_nonblack={nonblack}")
if nonblack < 500 or len(colors) > 300:
    print("unavailable screenshot unexpected content")
    sys.exit(1)
PY
  then
    fail "unavailable screenshot check failed"
  fi
  grep -F "PROOF UNAVAILABLE" "$QS_LOG" || true
fi

if [ "$FAILED" -ne 0 ]; then
  echo "===== QS LOG =====" >&2
  cat "$QS_LOG" >&2
  echo "RESULT: FAIL mode=$MODE" >&2
  exit 1
fi
echo "RESULT: PASS mode=$MODE"
