#!/usr/bin/env bash
# End-to-end check through the web entry point. Usage: BASE=http://localhost:3000 ./scripts/smoke-test.sh
# It pauses one broker for a few seconds and resumes it, so run it on a demo cluster only.
set -u
BASE=${BASE:-http://localhost:3000}
ok=0; bad=0
pass() { echo "  ✓ $1"; ok=$((ok+1)); }
fail() { echo "  ✗ $1"; bad=$((bad+1)); }
expect() { if [ "$2" = "$3" ]; then pass "$1"; else fail "$1 (got '$2', want '$3')"; fi; }
ov() { curl -sf "$BASE/api/overview"; }
j() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
post() { curl -s -o /dev/null -w '%{http_code}' -XPOST -H 'content-type: application/json' -d "$2" "$BASE$1"; }

# Small readers over /api/overview
alive()     { ov | j 'sum(b["alive"] for b in d["brokers"])'; }
full_isr()  { ov | j 'sum(len(p["isr"]) == 3 for p in d["partitions"] if p["topic"] == "orders")'; }
leader0()   { ov | j 'next(p["leader"] for p in d["partitions"] if p["topic"] == "orders" and p["partition"] == 0)'; }
lag()       { ov | j 'sum(next(g for g in d["groups"] if g["grp"] == "'"$1"'")["lag"].values())'; }
shop()      { ov | j 'd["shop"]["'"$1"'"]'; }

echo "Mạch Tin smoke test against $BASE"
if curl -sf "$BASE/" | grep -q 'Mạch Tin'; then pass "trang web trả về 200"; else fail "trang web trả về 200"; fi
expect "3 broker đang sống" "$(alive)" 3
expect "chủ đề orders: cả 6 phân vùng đủ 3 bản sao đồng bộ" "$(full_isr)" 6

R=$(curl -sf -XPOST -H 'content-type: application/json' -d '{"count":300,"acks":"all","batch":20}' "$BASE/api/produce")
expect "gửi 300 tin với acks=all, không tin nào lỗi" "$(echo "$R" | j 'd["failed"]')/$(echo "$R" | j 'd["sent"]')" 0/300

expect "tên chủ đề sai bị từ chối" "$(post /api/topics '{"name":"Bad Name","partitions":3,"replication":2}')" 422
T="smoke$(date +%s)"
expect "tạo chủ đề mới 3 phân vùng × 2 bản sao" "$(post /api/topics '{"name":"'"$T"'","partitions":3,"replication":2}')" 201

sleep 4
L=$(lag billing)
if [ "$L" -lt 500 ]; then pass "nhóm billing đọc kịp (còn $L tin chưa xử lý)"; else fail "nhóm billing còn $L tin chưa xử lý"; fi

LEAD=$(leader0)
curl -sf -XPOST "$BASE/api/brokers/$LEAD/pause" >/dev/null
moved=""; t0=$(date +%s.%N)
for i in $(seq 1 40); do
  NEW=$(leader0)
  if [ "$NEW" != "$LEAD" ] && [ "$NEW" != "-1" ]; then moved=1; break; fi
  sleep 0.5
done
secs=$(python3 -c "print(round($(date +%s.%N) - $t0, 1))")
if [ -n "$moved" ]; then pass "tạm dừng broker $LEAD: phân vùng 0 có leader mới ($NEW) sau ${secs}s"; else fail "phân vùng 0 không đổi leader sau ${secs}s"; fi

R=$(curl -sf -XPOST -H 'content-type: application/json' -d '{"count":100,"acks":"all","batch":10}' "$BASE/api/produce")
expect "vẫn gửi được với acks=all khi thiếu một broker" "$(echo "$R" | j 'd["failed"]')" 0

curl -sf -XPOST "$BASE/api/brokers/$LEAD/resume" >/dev/null
back=""
for i in $(seq 1 30); do
  if [ "$(full_isr)" = 6 ]; then back=1; break; fi
  sleep 1
done
if [ -n "$back" ]; then pass "broker $LEAD chạy lại và vào lại ISR của cả 6 phân vùng"; else fail "broker $LEAD chưa vào lại ISR đủ 6 phân vùng"; fi
expect "không đơn nào sai thứ tự theo khách hàng" "$(shop out_of_order)" 0

echo "$ok passed, $bad failed"
[ "$bad" -eq 0 ]
