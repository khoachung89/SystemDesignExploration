#!/usr/bin/env bash
# Smoke test for Nhịp Đo. Run after `docker compose up --build -d` and about
# one minute of warm-up:   ./scripts/smoke-test.sh   (or BASE=http://host:port)
set -u
BASE=${BASE:-http://localhost:3000}
pass=0; fail=0
ok()  { echo "  ok   $1"; pass=$((pass+1)); }
bad() { echo "  FAIL $1"; fail=$((fail+1)); }
q()   { curl -sfG "$BASE/tsdb/api/query" --data-urlencode "query=$1"; }
# first value of an instant query, or empty
v1()  { q "$1" | python3 -c 'import json,sys; r=json.load(sys.stdin)["result"]; print(r[0]["value"] if r else "")' 2>/dev/null; }
chaos() { curl -sf -o /dev/null -XPOST "$BASE/api/chaos" -H 'content-type: application/json' -d "{\"instance\":\"$1\",\"mode\":\"$2\"}"; }
firing() { curl -sf "$BASE/api/alerts" | python3 -c "import json,sys; print(any(a['state']=='firing' and a['labels'].get('instance')=='$1' for a in json.load(sys.stdin)))"; }

echo "1. Dashboard and API"
curl -sf -o /dev/null "$BASE/" && ok "dashboard served" || bad "dashboard"
n=$(curl -sf "$BASE/api/targets" | python3 -c 'import json,sys; print(len(json.load(sys.stdin)))' 2>/dev/null)
[ "${n:-0}" -ge 5 ] && ok "$n targets registered" || bad "targets registered: ${n:-none}"

echo "2. Samples flow from collectors through the queue into the store"
up=$(v1 'sum(up)'); [ "${up%.*}" = "$n" ] && ok "up = 1 for all $n targets" || bad "sum(up) = ${up:-none}"
rps=$(v1 'sum(rate(http_requests_total[1m]))')
python3 -c "import sys; sys.exit(0 if float('${rps:-0}') > 10 else 1)" && ok "total request rate ${rps%.*}/s" || bad "request rate ${rps:-none}"
p95=$(v1 'histogram_quantile(0.95, sum by (le) (rate(http_request_duration_seconds_bucket[1m])))')
python3 -c "import sys; sys.exit(0 if 0 < float('${p95:-0}') < 2 else 1)" && ok "p95 latency $(printf %.3f "$p95")s" || bad "p95 ${p95:-none}"
lag=$(curl -sf "$BASE/api/overview" | python3 -c 'import json,sys; print(json.load(sys.stdin)["queue"].get("lag") or 0)')
[ "${lag:-99}" -lt 20 ] && ok "ingest lag $lag batches" || bad "ingest lag $lag"

echo "3. Only reads reach the store from outside"
code=$(curl -s -o /dev/null -w '%{http_code}' -XPOST "$BASE/tsdb/write" -d '{}')
[ "$code" = 404 ] && ok "POST /tsdb/write is $code" || bad "POST /tsdb/write is $code"
code=$(curl -s -o /dev/null -w '%{http_code}' -XPOST "$BASE/api/rules" -H 'content-type: application/json' \
  -d '{"name":"x","expr":"rate(","op":">","threshold":1,"for_s":0,"severity":"info","summary":"x"}')
[ "$code" = 422 ] && ok "a rule with a broken query is rejected ($code)" || bad "broken rule got $code"

echo "4. Taking an instance down raises an alert, bringing it back clears it (up to ~70s)"
victim=$(curl -sf "$BASE/api/targets" | python3 -c 'import json,sys; print(sorted(t["instance"] for t in json.load(sys.stdin))[-1])')
chaos "$victim" down
for i in $(seq 1 14); do sleep 5; [ "$(firing "$victim")" = True ] && break; done
[ "$(firing "$victim")" = True ] && ok "$victim down: alert firing after $((i*5))s" || bad "$victim down: no alert"
chaos "$victim" normal
for i in $(seq 1 14); do sleep 5; [ "$(firing "$victim")" = False ] && break; done
[ "$(firing "$victim")" = False ] && ok "$victim back: alert resolved after $((i*5))s" || bad "$victim back: alert still firing"

echo
echo "$pass passed, $fail failed"
[ "$fail" -eq 0 ]
