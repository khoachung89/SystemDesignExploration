#!/usr/bin/env bash
# Smoke test for Chốn Nghỉ. Run after `docker compose up -d`.
# BASE=http://localhost:3000 ./scripts/smoke-test.sh
set -u
BASE=${BASE:-http://localhost:3000}
pass=0; fail=0
ok()  { echo "  ok   $1"; pass=$((pass+1)); }
bad() { echo "  FAIL $1"; fail=$((fail+1)); }
j()   { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)" 2>/dev/null; }
uuid(){ python3 -c 'import uuid; print(uuid.uuid4())'; }
day() { python3 -c "import datetime as d; print((d.datetime.now(d.UTC).date()+d.timedelta(days=$1)).isoformat())"; }

for i in $(seq 1 60); do curl -sf -o /dev/null "$BASE/api/cities" && break; sleep 2; done
IN=$(day 15); OUT=$(day 17)

curl -sf -o /dev/null "$BASE/" && ok "web page served" || bad "web page"

n=$(curl -s "$BASE/api/search?from=$IN&to=$OUT&guests=2" | j 'len(d["hotels"])')
[ "${n:-0}" -ge 8 ] && ok "search across shards finds $n hotels" || bad "search found ${n:-none}"

shards=$(curl -s "$BASE/api/shards" | j 'len([s for s in d if s["hotels"]])')
[ "${shards:-0}" = 2 ] && ok "hotels are spread over 2 shards" || bad "shards with hotels: ${shards:-none}"

before=$(curl -s "$BASE/api/hotels/3?from=$IN&to=$OUT" | j 'd["rooms"][0]["left"]')
ID=$(uuid)
body="{\"id\":\"$ID\",\"hotel_id\":3,\"room_type_id\":31,\"check_in\":\"$IN\",\"check_out\":\"$OUT\",\"rooms\":1,\"guest_name\":\"Thử\",\"guest_email\":\"smoke@example.test\"}"
c1=$(curl -s -o /dev/null -w '%{http_code}' -XPOST "$BASE/api/reservations" -H 'content-type: application/json' -d "$body")
c2=$(curl -s -o /dev/null -w '%{http_code}' -XPOST "$BASE/api/reservations" -H 'content-type: application/json' -d "$body")
after=$(curl -s "$BASE/api/hotels/3?from=$IN&to=$OUT" | j 'd["rooms"][0]["left"]')
[ "$c1" = 201 ] && [ "$c2" = 200 ] && [ $((before - after)) = 1 ] && ok "booking sent twice holds exactly one room ($before -> $after)" || bad "double send: $c1 $c2, left $before -> $after"

r=$(curl -s -XPOST "$BASE/api/reservations/$ID/pay" | j 'd["result"]')
r2=$(curl -s -XPOST "$BASE/api/reservations/$ID/pay" | j 'd["result"]')
[ "$r" = paid ] && [ "$r2" = paid ] && ok "paying twice is fine" || bad "pay: $r / $r2"

twice=$(curl -s "$BASE/api/payments/stats" | j 'd["bookings_charged_twice"]')
[ "$twice" = 0 ] && ok "no booking charged twice" || bad "charged twice: ${twice:-none}"

res=$(curl -s -XPOST "$BASE/api/lab/race" -H 'content-type: application/json' -d '{"strategy":"atomic","requests":40,"rooms_left":2}')
s=$(echo "$res" | j 'd["succeeded"]'); o=$(echo "$res" | j 'd["oversold"]')
[ "$s" = 2 ] && [ "$o" = 0 ] && ok "40 guests race for 2 rooms: 2 win, none oversold" || bad "race: $res"

res=$(curl -s -XPOST "$BASE/api/lab/double-submit" -H 'content-type: application/json' -d '{"copies":8}')
[ "$(echo "$res" | j 'd["created"], d["bookings_with_this_id"]')" = "1 1" ] && ok "8 copies at once make one booking" || bad "double submit: $res"

c=$(curl -s -XPOST "$BASE/api/reservations/$ID/cancel" | j 'd["result"], d["refunded"]')
[ "$c" = "cancelled True" ] && ok "cancel gives the room back and refunds" || bad "cancel: $c"

a=$(curl -s "$BASE/api/audit" | j 'd["ok"]')
[ "$a" = True ] && ok "reserved counts match the bookings that hold rooms" || bad "audit: ${a:-none}"

echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
