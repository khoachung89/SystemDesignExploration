#!/usr/bin/env bash
# Smoke test for chapter 5. Needs curl and python3.
#   docker compose up --build -d && ./scripts/smoke-test.sh
# Without Docker, point BASE at the router (or the UI) and give your own commands
# to stop and start one cache node, e.g. STOP_NODE="kill ..." START_NODE="...".
set -uo pipefail
cd "$(dirname "$0")/.."

BASE=${BASE:-http://localhost:3000}
UI=${UI:-$BASE}
STOP_NODE=${STOP_NODE:-docker compose stop node-2}
START_NODE=${START_NODE:-docker compose start node-2}
KEYS=2000
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
post_node() { curl -s -X POST -H 'content-type: application/json' -d "{\"name\":\"$1\"}" "$BASE/api/nodes"; }

# Every key must be readable and held by exactly its owners (2 copies).
check_all() {
  curl -s "$BASE/api/keys?limit=5000" | python3 -c "
import json,sys
d=json.load(sys.stdin)
bad=[k['key'] for k in d['keys'] if sorted(k['holders'])!=sorted(k['owners'])]
print(d['total'], len(bad))"
}

echo "1. UI is served"
code=$(curl -s -o /dev/null -w '%{http_code}' "$UI/")
[ "$code" = 200 ] && ok "UI trả về 200" || bad "UI trả về $code"

echo "2. Ring starts with 4 nodes and one spare"
# Put node-5 back as a spare and node-2 back on the ring, in case an earlier run stopped halfway.
curl -s -X DELETE "$BASE/api/nodes/node-5" >/dev/null
post_node node-2 >/dev/null
ring=$(curl -s "$BASE/api/ring" | json "' '.join(n['name'] for n in d['nodes'] if n['in_ring'])")
[ "$ring" = "node-1 node-2 node-3 node-4" ] && ok "vòng: $ring" || bad "vòng: '$ring'"

echo "3. Seed $KEYS keys"
curl -s -X POST "$BASE/api/clear" >/dev/null
w=$(curl -s -X POST "$BASE/api/seed?count=$KEYS" | json "d['written']")
[ "$w" = "$KEYS" ] && ok "đã ghi $w key" || bad "chỉ ghi được $w key"

echo "4. Write and read one key"
own=$(curl -s -X PUT --data 'xin chào' "$BASE/api/kv/greeting" | json "len(d['acks'])")
val=$(curl -s "$BASE/api/kv/greeting" | json "d['value']")
[ "$own" = 2 ] && [ "$val" = "xin chào" ] && ok "ghi vào 2 node, đọc lại đúng" || bad "acks=$own value=$val"

echo "5. Adding node-5 moves about 1/5 of the keys"
moved=$(post_node node-5 | json "round(100*d['keys_moved']/d['scanned_keys'])")
if [ "${moved:-0}" -ge 10 ] && [ "${moved:-0}" -le 30 ]; then ok "$moved% key đổi chủ chính (lý tưởng 20%)"; else bad "$moved% key đổi chủ"; fi
read -r total misplaced < <(check_all)
[ "$misplaced" = 0 ] && ok "$total key, key nào cũng đúng 2 bản ở đúng chủ" || bad "$misplaced key nằm sai chỗ"

echo "6. Removing node-5 drains it first"
curl -s -X DELETE "$BASE/api/nodes/node-5" >/dev/null
read -r total misplaced < <(check_all)
k5=$(curl -s "$BASE/api/ring" | json "[n['keys'] for n in d['nodes'] if n['name']=='node-5'][0]")
[ "$misplaced" = 0 ] && [ "$k5" = 0 ] && [ "$total" = $((KEYS+1)) ] && ok "node-5 rỗng, đủ $total key" || bad "total=$total misplaced=$misplaced node-5=$k5"

echo "7. A crashed node is evicted and its copies rebuilt"
$STOP_NODE >/dev/null 2>&1
for _ in $(seq 1 20); do
  s=$(curl -s "$BASE/api/ring" | json "[n['in_ring'] for n in d['nodes'] if n['name']=='node-2'][0]")
  [ "$s" = False ] && break; sleep 1
done
sleep 1
read -r total misplaced < <(check_all)
reads=$(python3 - "$BASE" <<'PY'
import sys, urllib.request
base=sys.argv[1]; fails=0
for i in range(0, 2000, 23):
    try: urllib.request.urlopen(f"{base}/api/kv/user:{i:05d}")
    except Exception: fails += 1
print(fails)
PY
)
[ "$s" = False ] && [ "$misplaced" = 0 ] && [ "$total" = $((KEYS+1)) ] && [ "$reads" = 0 ] \
  && ok "node-2 bị loại, vẫn đủ $total key với 2 bản sao, đọc thử không lỗi" \
  || bad "in_ring=$s total=$total misplaced=$misplaced read_failures=$reads"
$START_NODE >/dev/null 2>&1
for _ in $(seq 1 20); do
  up=$(curl -s "$BASE/api/ring" | json "[n['up'] for n in d['nodes'] if n['name']=='node-2'][0]")
  [ "$up" = True ] && break; sleep 1
done
post_node node-2 >/dev/null

echo "8. Simulator: modulo vs ring"
read -r mod rg < <(curl -s "$BASE/api/simulate?nodes=4&vnodes=100&keys=20000" | json "' '.join(str(round(r['moved_on_add_pct'])) for r in d['results'] if r['strategy'] in ('modulo','ring'))")
[ "${mod:-0}" -ge 60 ] && [ "${rg:-100}" -le 30 ] && ok "thêm 1 node: hash%N đổi $mod%, vòng băm đổi $rg%" || bad "modulo=$mod ring=$rg"

echo
echo "Kết quả: $pass đạt, $fail lỗi"
[ "$fail" = 0 ]
