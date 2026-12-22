#!/usr/bin/env bash
# Smoke test for Đếm Nhấp. Run after `docker compose up --build -d`.
# Takes about 2 minutes because it waits for whole minutes to close.
#   ./scripts/smoke-test.sh        (or BASE=http://host:port)
set -u
BASE=${BASE:-http://localhost:3000}
pass=0; fail=0
ok()  { echo "  ok   $1"; pass=$((pass+1)); }
bad() { echo "  FAIL $1"; fail=$((fail+1)); }
j()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
now_ms() { python3 -c 'import time; print(int(time.time()*1000))'; }

echo "1. Dashboard and ingest"
curl -sf -o /dev/null "$BASE/" && ok "dashboard served" || bad "dashboard"
id="smoke-$(date +%s)"
body="[{\"click_id\":\"$id\",\"ad_id\":\"ad-99\",\"user_id\":\"s\",\"ip\":\"192.0.2.9\",\"country\":\"VN\",\"ts\":$(now_ms)}]"
r=$(curl -s -XPOST "$BASE/v1/clicks" -H 'content-type: application/json' -d "$body")
[ "$(echo "$r" | j 'd["accepted"]')" = 1 ] && ok "a click is accepted" || bad "accept: $r"
r=$(curl -s -XPOST "$BASE/v1/clicks" -H 'content-type: application/json' -d "$body")   # same click_id again
[ "$(echo "$r" | j 'd["accepted"]')" = 1 ] && ok "the same click sent twice is accepted again (de-dup happens later)" || bad "resend: $r"
r=$(curl -s -XPOST "$BASE/v1/clicks" -H 'content-type: application/json' -d '[{"click_id":"x","ad_id":"ad-01","ts":4102444800000}]')
[ "$(echo "$r" | j 'd["rejected"]')" = 1 ] && ok "a click from the future is rejected" || bad "future click: $r"

echo "2. Generator, partitions and aggregators"
curl -sf -o /dev/null -XPOST "$BASE/api/generator" -H 'content-type: application/json' -d '{"rps":50}' && ok "generator set to 50 clicks/s" || bad "generator"
leaders=$(curl -sf "$BASE/api/overview" | j 'sum(1 for a in d["aggregators"] if a.get("leader"))')
[ "${leaders:-0}" = 2 ] && ok "one aggregator writing for each of 2 partitions" || bad "aggregators writing: ${leaders:-none}"

echo "3. Waiting for the smoke click's minute to close (up to 100 s)"
for i in $(seq 1 20); do
  sleep 5
  n=$(curl -sf "$BASE/api/ads/ad-99/clicks?minutes=10" | j 'sum(r["valid"] for r in d)')
  [ "${n:-0}" -ge 1 ] && break
done
[ "${n:-0}" = 1 ] && ok "ad-99 counted exactly once after ${i}x5 s" || bad "ad-99 count is ${n:-none}"
top=$(curl -sf "$BASE/api/top?minutes=60&n=3" | j 'len(d["ads"])')
[ "${top:-0}" -ge 3 ] && ok "top ads query returns ${top} ads" || bad "top ads: ${top:-none}"

echo "4. Reconciliation: every distinct raw click is counted or recorded as late"
sleep 10
r=$(curl -sf "$BASE/api/reconcile?minutes=5")
rows=$(echo "$r" | j 'len(d["rows"])'); okrows=$(echo "$r" | j 'sum(1 for x in d["rows"] if x["explained"])')
[ "${rows:-0}" -ge 1 ] && [ "$rows" = "$okrows" ] && ok "$okrows of $rows minutes reconcile" || bad "reconcile: $okrows of $rows"
conf=$(curl -sf "$BASE/api/overview" | j 'sum(a.get("rows_conflicted",0) for a in d["aggregators"])')
[ "${conf:-1}" = 0 ] && ok "no minute was written twice" || bad "rows written twice: $conf"

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
