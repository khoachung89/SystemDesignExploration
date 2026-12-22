#!/usr/bin/env bash
# Smoke test for chapter 6. Needs curl and python3.
#   docker compose up --build -d && ./scripts/smoke-test.sh
# It goes through the UI's nginx (BASE), which forwards /n/<node>/... to one node.
# Crashes and partitions are simulated through each node's /admin API, so no container
# is stopped. NODES lists the node names (kv-0 … kv-4 on Kubernetes).
set -uo pipefail

BASE=${BASE:-http://localhost:3000}
NODES=(${NODES:-node-1 node-2 node-3 node-4 node-5})
FAIL_WAIT=${FAIL_WAIT:-7}       # a little more than FAIL_AFTER, so gossip notices a crash
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
get()  { curl -s "$BASE/n/$1$2"; }
send() { curl -s -X "$1" -H 'content-type: application/json' -d "$4" "$BASE/n/$2$3"; }
down() { send POST "$1" /admin/down "{\"down\":$2}" >/dev/null; }
cut()  { # cut A B on|off: block traffic both ways between node A and node B
  send POST "$1" /admin/block "{\"peers\":[\"$2\"],\"blocked\":$3}" >/dev/null
  send POST "$2" /admin/block "{\"peers\":[\"$1\"],\"blocked\":$3}" >/dev/null; }
owners() { get "${NODES[0]}" "/admin/owners?key=$1" | json "' '.join(d['intended'])"; }
holds()  { get "$1" /admin/keys | json "sum(1 for k in d if k['key']=='$2')"; }
reset_all() { for x in "${NODES[@]}"; do down "$x" false; for y in "${NODES[@]}"; do send POST "$x" /admin/block "{\"peers\":[\"$y\"],\"blocked\":false}" >/dev/null; done; done; }

RUN=$RANDOM
reset_all

echo "1. Every node is up and sees all ${#NODES[@]} members alive"
sleep 2
good=0
for x in "${NODES[@]}"; do
  a=$(get "$x" /admin/status | json "sum(m['alive'] for m in d['members'])" 2>/dev/null)
  [ "$a" = "${#NODES[@]}" ] && good=$((good+1))
done
[ "$good" = "${#NODES[@]}" ] && ok "${#NODES[@]}/${#NODES[@]} node thấy đủ thành viên sống" || bad "chỉ $good node thấy đủ thành viên"

echo "2. Quorum write on one node, quorum read on another"
K="cart:$RUN"
w=$(send PUT "${NODES[0]}" "/kv/$K" '{"value":"apple"}' | json "d['acks'], d['ok']")
r=$(get "${NODES[2]}" "/kv/$K" | json "d['siblings'][0]['value'], len(d['siblings'])")
[ "$w" = "2 True" ] && [ "$r" = "apple 1" ] && ok "ghi W=2 ($w), đọc R=2 qua node khác: $r" || bad "ghi: $w / đọc: $r"

echo "3. One owner crashes: the write still succeeds and a stand-in keeps a hint"
read -r o1 o2 o3 <<<"$(owners "$K")"
coord=$(for x in "${NODES[@]}"; do [ "$x" != "$o1" ] && echo "$x" && break; done)
down "$o1" true; sleep "$FAIL_WAIT"
ctx=$(get "$coord" "/kv/$K" | json "json.dumps(d['context'])")
w=$(send PUT "$coord" "/kv/$K?w=3" "{\"value\":\"apple,banana\",\"context\":$ctx}" | json "d['ok'], [r['hint_for'] for r in d['replicas'] if r.get('hint_for')]")
[[ "$w" == "True ['$o1']" ]] && ok "$o1 sập, W=3 vẫn đủ nhờ node giữ hộ: $w" || bad "ghi khi $o1 sập: $w"

echo "4. The owner comes back and gets its data through hinted handoff"
down "$o1" false; sleep "$FAIL_WAIT"
v=$(get "$o1" /admin/keys | json "[v['value'] for k in d if k['key']=='$K' for v in k['versions']]")
[ "$v" = "['apple,banana']" ] && ok "$o1 nhận lại giá trị mới: $v" || bad "$o1 đang giữ: $v"

echo "5. A partition lets both sides write: the next read returns two siblings"
ctx=$(get "$o1" "/kv/$K" | json "json.dumps(d['context'])")
for x in "$o2" "$o3"; do cut "$o1" "$x" true; done
send PUT "$o1" "/kv/$K?w=1" "{\"value\":\"apple,banana,cherry\",\"context\":$ctx}" >/dev/null
send PUT "$o2" "/kv/$K?w=1" "{\"value\":\"apple,banana,durian\",\"context\":$ctx}" >/dev/null
for x in "$o2" "$o3"; do cut "$o1" "$x" false; done
res=$(get "$coord" "/kv/$K?r=3")
s=$(echo "$res" | json "sorted(s['value'] for s in d['siblings'])")
[ "$s" = "['apple,banana,cherry', 'apple,banana,durian']" ] && ok "2 phiên bản song song: $s" || bad "sau chia cắt: $s"

echo "6. Writing back with the merged context resolves them into one version"
ctx=$(echo "$res" | json "json.dumps(d['context'])")
send PUT "$coord" "/kv/$K?w=3" "{\"value\":\"apple,banana,cherry,durian\",\"context\":$ctx}" >/dev/null
s=$(get "$coord" "/kv/$K?r=3" | json "[s['value'] for s in d['siblings']]")
[ "$s" = "['apple,banana,cherry,durian']" ] && ok "còn 1 phiên bản: $s" || bad "sau khi gộp: $s"

echo "7. Read repair fixes a replica that missed a write"
K2="profile:$RUN"
read -r p1 p2 p3 <<<"$(owners "$K2")"
for x in "$p2" "$p3"; do cut "$p1" "$x" true; done
send PUT "$p1" "/kv/$K2?w=1" '{"value":"Hanoi"}' >/dev/null
for x in "$p2" "$p3"; do cut "$p1" "$x" false; done
before=$(holds "$p3" "$K2")
get "$p1" "/kv/$K2?r=3" >/dev/null; sleep 1
after=$(holds "$p3" "$K2")
[ "$before" = 0 ] && [ "$after" = 1 ] && ok "$p3 thiếu key trước khi đọc, có sau khi đọc" || bad "$p3: trước $before, sau $after"

echo "8. Anti-entropy rebuilds a wiped node by comparing Merkle trees"
for i in $(seq 1 120); do send PUT "${NODES[$((i % ${#NODES[@]}))]}" "/kv/seed:$RUN:$i" "{\"value\":\"v$i\"}" >/dev/null; done
victim=${NODES[4]}
had=$(get "$victim" /admin/status | json "d['keys']")
send POST "$victim" /admin/wipe '{}' >/dev/null
send POST "$victim" /admin/anti-entropy '{}' >/dev/null
now=$(get "$victim" /admin/status | json "d['keys']")
again=$(send POST "$victim" /admin/anti-entropy '{}' | json "all(r['same_root'] for r in d)")
[ "$had" -gt 0 ] && [ "$now" = "$had" ] && [ "$again" = True ] && ok "$victim: $had key → 0 → $now, lần sau gốc Merkle đã khớp" || bad "$victim: $had → $now, khớp=$again"

echo "9. With 3 of 5 nodes down, W=3 fails cleanly and R=1 still reads"
for x in "${NODES[@]:2:3}"; do down "$x" true; done; sleep "$FAIL_WAIT"
code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT -d '{"value":"x"}' "$BASE/n/${NODES[0]}/kv/$K?w=3")
read1=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/n/${NODES[0]}/kv/$K?r=1")
reset_all
[ "$code" = 503 ] && [ "$read1" != 503 ] && ok "W=3 khi chỉ còn 2 node: HTTP $code; R=1 vẫn trả lời: HTTP $read1" || bad "W=3: $code, R=1: $read1"

echo
echo "Kết quả: $pass đạt, $fail lỗi"
[ "$fail" = 0 ]
