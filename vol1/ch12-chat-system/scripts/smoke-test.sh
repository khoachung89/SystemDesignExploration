#!/usr/bin/env bash
# Smoke test for chapter 12. Needs curl and python3.
#   docker compose up --build -d && ./scripts/smoke-test.sh
# The WebSocket checks run inside the loadgen container (or a local loadgen
# binary if LOADGEN is set, e.g. LOADGEN=server/target/debug/loadgen).
set -uo pipefail

BASE=${BASE:-http://localhost:3000}
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
get() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
post() { curl -s -X POST -H 'content-type: application/json' -d "$2" "$BASE$1"; }

echo "1. UI and API answer through nginx"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = 200 ] && ok "UI trả về 200" || bad "UI trả về $code"
post /api/reset '{}' >/dev/null
alive=$(curl -s "$BASE/api/stats" | get 'sum(1 for s in d["servers"] if s["alive"])')
[ "${alive:-0}" -ge 2 ] && ok "có $alive server chat đang sống" || bad "chỉ có ${alive:-0} server sống"

echo "2. Login and discovery"
T=$(post /api/login '{"user_id":1}' | get 'd["token"]')
[ -n "$T" ] && ok "đăng nhập An lấy được token" || bad "không lấy được token"
c=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/conversations")
[ "$c" = 401 ] && ok "không có token thì bị chặn (401)" || bad "không token trả về $c"
srv=$(curl -s "$BASE/api/connect" -H "authorization: Bearer $T" | get 'd["server"]')
[[ "$srv" == chat-* ]] && ok "discovery chỉ tới $srv" || bad "discovery trả về '$srv'"
n=$(curl -s "$BASE/api/conversations" -H "authorization: Bearer $T" | get 'len(d)')
[ "${n:-0}" -ge 3 ] && ok "An có $n cuộc trò chuyện" || bad "An có ${n:-0} cuộc trò chuyện"

echo "3. WebSocket checks (send, ack, cross-server delivery, duplicates, presence, history)"
if [ -n "${LOADGEN:-}" ]; then
  out=$("$LOADGEN" check "$BASE" 2>&1)
else
  out=$(docker compose --profile tools run --rm -T loadgen check http://web 2>&1)
fi
echo "$out" | sed 's/^/    /'
echo "$out" | grep -q "0 lỗi" && ok "loadgen check đạt hết" || bad "loadgen check có lỗi"

echo
echo "Kết quả: $pass đạt, $fail lỗi"
[ $fail = 0 ]
