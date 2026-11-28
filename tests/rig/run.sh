#!/usr/bin/env bash
# Test rig: builds and starts a copy of the app on http://127.0.0.1:${RIG_PORT:-3105}
# wired to FAKE outside services (tests/rig/fakes.cjs) and a fake copy of the
# dashboard pointed at the sandbox sheet id. Nothing it does can reach the live
# sheet, QuickBooks, Calendly, Robert's phone or any customer.
#   tests/rig/run.sh            build + seed + start (prints the rig folder)
#   RIG_DIR=/tmp/x tests/rig/run.sh
#   RIG_SKIP_BUILD=1 tests/rig/run.sh   reseed + restart the last build
# Then: node tests/rig/attack-api.mjs, node tests/rig/attack-finalize.mjs
set -euo pipefail
REPO="$(cd "$(dirname "$0")/../.." && pwd)"
RIG_DIR="${RIG_DIR:-/workspace/eei-rig}"
PORT="${RIG_PORT:-3105}"
SANDBOX_SHEET="1Ge2mLOidNaSr97Nm3IScpJVpxTpQBGvm3rGTfEhkwcg"
APP="$RIG_DIR/app"
mkdir -p "$RIG_DIR"
# RIG_SKIP_BUILD=1 reuses the last build (just reseeds and restarts).
if [ "${RIG_SKIP_BUILD:-}" != 1 ] || [ ! -d "$APP/.next" ]; then
  RIG_SKIP_BUILD=0
  rm -rf "$APP" && mkdir -p "$APP"
  (cd "$REPO" && tar --exclude=./node_modules --exclude=./.next --exclude=./.git -cf - .) | (cd "$APP" && tar -xf -)
  cp -al "$REPO/node_modules" "$APP/node_modules" 2>/dev/null || cp -a "$REPO/node_modules" "$APP/node_modules"
  # Test copy only: let the fake phone past the login wall (same edit the phone-test
  # workflow makes). Never committed, never deployed.
  sed -i 's/  if (isPublic(req)) return;/  if (isPublic(req) || process.env.LOCAL_TEST_OPEN === "1") return;/' "$APP/src/proxy.ts"
  grep -q LOCAL_TEST_OPEN "$APP/src/proxy.ts"
fi
node "$REPO/tests/rig/seed.mjs" "$RIG_DIR" >/dev/null
: > "$RIG_DIR/outbox.jsonl"
echo '{}' > "$RIG_DIR/faults.json"
# shellcheck disable=SC1091
source "$RIG_DIR/env.sh"
export NEXT_PUBLIC_DASHBOARD_SHEET_ID="$SANDBOX_SHEET" RIG_SHEET_ID="$SANDBOX_SHEET"
export RIG_STATE="$RIG_DIR/state.json" RIG_OUTBOX="$RIG_DIR/outbox.jsonl" RIG_FAULTS="$RIG_DIR/faults.json"
export NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY=pk_live_Y2xlcmsuZXhhbXBsZS5jb20k CLERK_SECRET_KEY=sk_live_dummy NEXT_TELEMETRY_DISABLED=1
if [ "${RIG_SKIP_BUILD:-}" != 1 ]; then (cd "$APP" && npx next build >"$RIG_DIR/build.log" 2>&1) || { tail -30 "$RIG_DIR/build.log"; exit 1; }; fi
# Stop a previous rig server on this port (only one started with RIG_STATE, i.e. ours).
for pid in $(ss -ltnp 2>/dev/null | grep ":$PORT " | grep -o 'pid=[0-9]*' | cut -d= -f2); do
  if tr '\0' '\n' < "/proc/$pid/environ" 2>/dev/null | grep -q '^RIG_STATE='; then kill "$pid"; sleep 1; else echo "port $PORT is used by something else"; exit 1; fi
done
cd "$APP"
LOCAL_TEST_OPEN=1 NODE_OPTIONS="--require $REPO/tests/rig/preload.cjs" nohup npx next start -p "$PORT" >"$RIG_DIR/server.log" 2>&1 &
for _ in $(seq 1 60); do curl -sf -o /dev/null "http://127.0.0.1:$PORT/privacy" && break; sleep 1; done
curl -sf -o /dev/null "http://127.0.0.1:$PORT/privacy" || { tail -30 "$RIG_DIR/server.log"; exit 1; }
echo "rig up on http://127.0.0.1:$PORT  (state: $RIG_STATE, outbox: $RIG_OUTBOX)"
