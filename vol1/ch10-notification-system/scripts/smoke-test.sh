#!/usr/bin/env bash
# Smoke test for chapter 10. Needs curl and python3.
#   docker compose up --build -d && ./scripts/smoke-test.sh
# BASE is the UI (it forwards /api to the API).
set -uo pipefail

BASE=${BASE:-http://localhost:3000}
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
get() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
post() { curl -s -X POST -H 'content-type: application/json' -d "$2" "$BASE$1"; }
notify() { post /api/notify "$1"; }
outcomes() { get '",".join(sorted(r["outcome"] for r in d["results"]))'; }
# Waits until nothing is queued, sending or waiting for a retry.
settle() {
  for _ in $(seq 1 ${1:-40}); do
    busy=$(curl -s "$BASE/api/notifications?limit=500" | get 'sum(1 for n in d if n["status"] in ("queued","sending","retrying","scheduled"))')
    [ "$busy" = 0 ] && return 0
    sleep 1
  done
  return 1
}
count() { curl -s "$BASE/api/notifications?limit=500" | get "sum(1 for n in d if $1)"; }

echo "1. UI is served"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = 200 ] && ok "UI trả về 200" || bad "UI trả về $code"

post /api/reset '{}' >/dev/null
post /api/providers '{"push":{"latency_ms":20},"sms":{"latency_ms":20},"email":{"latency_ms":20}}' >/dev/null

echo "2. One event fans out to every device and channel of the user"
r=$(notify '{"event":"order_shipped","user_ids":[1],"data":{"order":"#1","eta":"mai"},"idempotency_key":"smoke-1"}' | outcomes)
[ "$r" = "queued,queued,queued" ] && ok "An: 2 điện thoại + 1 email = 3 tin" || bad "$r"

echo "3. All three are sent and reported delivered by the provider"
settle; sleep 1.5
n=$(count 'n["status"] == "delivered"')
[ "$n" = 3 ] && ok "3 tin đã tới máy" || bad "delivered=$n"

echo "4. Same idempotency key again creates nothing new"
r=$(notify '{"event":"order_shipped","user_ids":[1],"data":{"order":"#1","eta":"mai"},"idempotency_key":"smoke-1"}' | outcomes)
[ "$r" = "duplicate,duplicate,duplicate" ] && ok "gửi lại cùng khoá: 3 lần trùng, không gửi thêm" || bad "$r"

echo "5. Preferences and missing contacts"
r=$(notify '{"event":"weekly_promo","user_ids":[2,4],"data":{"discount":"10%"}}' | outcomes)
[ "$r" = "queued,queued,skipped_no_contact,skipped_optout,skipped_optout,skipped_optout" ] \
  && ok "Bình không có số điện thoại, Dũng đã tắt quảng cáo" || bad "$r"

echo "6. Marketing frequency cap: the third promo within the hour is held back"
notify '{"event":"weekly_promo","user_ids":[5],"channels":["email"],"data":{"discount":"10%"}}' >/dev/null
notify '{"event":"weekly_promo","user_ids":[5],"channels":["email"],"data":{"discount":"10%"}}' >/dev/null
r=$(notify '{"event":"weekly_promo","user_ids":[5],"channels":["email"],"data":{"discount":"10%"}}' | outcomes)
[ "$r" = "rate_limited" ] && ok "lần thứ ba trong giờ bị giữ lại" || bad "$r"

echo "7. A token for an uninstalled app is turned off"
notify '{"event":"new_follower","user_ids":[3],"data":{"follower":"Lan"}}' >/dev/null; settle
active=$(curl -s "$BASE/api/users" | get '[x["active"] for u in d for x in u["devices"] if x["token"] == "dead-chi-old"][0]')
[ "$active" = False ] && ok "token dead-chi-old đã bị tắt sau HTTP 410" || bad "active=$active"

echo "8. Email fails 50% of the time: retries get every message through"
post /api/providers '{"email":{"fail_rate":0.5,"latency_ms":10}}' >/dev/null
notify '{"event":"order_shipped","user_ids":[1,2,3,4,5],"channels":["email"],"data":{"order":"#8","eta":"mai"}}' >/dev/null
settle 60
sent=$(count 'n["event"] == "order_shipped" and n["channel"] == "email" and n["status"] in ("sent","delivered","opened")')
retried=$(count 'n["channel"] == "email" and n["attempts"] > 1')
[ "$sent" = 6 ] && ok "6/6 email tới nơi, $retried tin phải thử lại" || bad "sent=$sent"

echo "9. SMS gateway down: messages end in the dead-letter queue, then replay works"
post /api/providers '{"email":{"fail_rate":0,"latency_ms":10},"sms":{"down":true,"latency_ms":10}}' >/dev/null
notify '{"event":"otp_login","user_ids":[1],"data":{"code":"123456"}}' >/dev/null
settle 60
dead=$(curl -s "$BASE/api/stats" | get 'd["queues"]["sms"]["dead"]')
post /api/providers '{"sms":{"down":false,"latency_ms":10}}' >/dev/null
post /api/dlq/sms/replay '{}' >/dev/null; settle
otp=$(count 'n["event"] == "otp_login" and n["status"] in ("sent","delivered")')
[ "$dead" = 1 ] && [ "$otp" = 1 ] && ok "1 tin vào hàng đợi lỗi sau 5 lần thử, gửi lại thành công" || bad "dead=$dead otp=$otp"

echo "10. Scheduled send waits, then goes"
notify '{"event":"new_follower","user_ids":[5],"data":{"follower":"Minh"},"send_in_s":2}' >/dev/null
s1=$(count 'n["status"] == "scheduled"'); settle; s2=$(count 'n["event"] == "new_follower" and n["user_id"] == 5 and n["status"] in ("sent","delivered")')
[ "$s1" = 1 ] && [ "$s2" = 1 ] && ok "hẹn 2 s, chờ rồi gửi" || bad "scheduled=$s1 sent=$s2"

echo "11. The provider's inbox shows what the user actually received"
n=$(curl -s "$BASE/api/inbox/1" | get 'len(d)')
[ "$n" -ge 5 ] && ok "hộp thư giả của An có $n tin" || bad "inbox=$n"

echo
echo "Kết quả: $pass đạt, $fail lỗi"
[ "$fail" = 0 ]
