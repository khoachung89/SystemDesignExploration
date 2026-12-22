#!/usr/bin/env bash
# Checks the main paths through Ô Thư. Run after `docker compose up -d`.
set -u
BASE=${BASE:-http://localhost:3008}
pass=0; fail=0
ok()  { echo "OK   $1"; pass=$((pass+1)); }
bad() { echo "FAIL $1"; fail=$((fail+1)); }
J='content-type: application/json'
js() { python3 -c "import sys,json; d=json.load(sys.stdin); print($1)"; }

for i in $(seq 1 30); do curl -sf "$BASE/api/healthz" >/dev/null && break; sleep 2; done
curl -sf "$BASE/api/healthz" >/dev/null && ok "API khỏe" || bad "API không trả lời"

login() { curl -s -XPOST "$BASE/api/login" -H "$J" -d "{\"address\":\"$1\"}" | js 'd["token"]'; }
LAN=$(login lan@othu.test); MINH=$(login minh@othu.test)
[ -n "$LAN" ] && ok "đăng nhập demo" || bad "đăng nhập demo"

code=$(curl -s -XPOST "$BASE/api/lab/external-send" -H "$J" -d '{"to":"lan@othu.test","subject":"Kiểm tra khói"}' | js 'd["code"]')
[ "$code" = 250 ] && ok "SMTP nhận thư từ bên ngoài (250)" || bad "SMTP nhận thư: $code"
code=$(curl -s -XPOST "$BASE/api/lab/external-send" -H "$J" -d '{"to":"khongai@othu.test"}' | js 'd["code"]')
[ "$code" = 550 ] && ok "người không tồn tại bị từ chối ngay (550)" || bad "người không tồn tại: $code"
curl -s -XPOST "$BASE/api/lab/external-send" -H "$J" -d '{"to":"lan@othu.test","spammy":true}' >/dev/null
sleep 3
n=$(curl -s "$BASE/api/threads?folder=spam" -H "authorization: Bearer $LAN" | js 'len(d)')
[ "${n:-0}" -ge 1 ] && ok "thư giống rác vào Thư rác" || bad "thư rác: $n"

R=$(curl -s -XPOST "$BASE/api/send" -H "authorization: Bearer $LAN" -H "$J" \
  -d '{"to":["minh@othu.test","ban.be@xa.test"],"subject":"Smoke họp nhóm","body":"Chiều nay họp."}')
[ "$(echo "$R" | js 'd["local"]')" = 1 ] && ok "gửi nội bộ tới Minh" || bad "gửi: $R"
sleep 3
n=$(curl -s "$BASE/api/lab/xa" | js 'sum(1 for m in d["messages"] if "ban.be@xa.test" in m["rcpts"])')
[ "${n:-0}" -ge 1 ] && ok "thư ra ngoài tới xa.test" || bad "thư ra ngoài: $n"

curl -s -XPOST "$BASE/api/send" -H "authorization: Bearer $LAN" -H "$J" -d '{"to":["khongco@xa.test"],"subject":"Smoke trả thư","body":"x"}' >/dev/null
sleep 3
n=$(curl -s "$BASE/api/threads" -H "authorization: Bearer $LAN" | js 'sum(1 for t in d if t["from_addr"].startswith("mailer-daemon"))')
[ "${n:-0}" -ge 1 ] && ok "thư bị trả về (bounce) vào hộp của Lan" || bad "bounce: $n"

n=$(curl -s "$BASE/api/search?q=smoke%20hop%20nhom" -H "authorization: Bearer $MINH" | js 'len(d["results"])')
[ "${n:-0}" -ge 1 ] && ok "tìm kiếm không dấu" || bad "tìm kiếm: $n"

codes=""
for i in 1 2 3 4 5 6 7; do
  codes+=$(curl -s -o /dev/null -w '%{http_code} ' -XPOST "$BASE/api/send" -H "authorization: Bearer $MINH" -H "$J" \
    -d '{"to":["nv001@othu.test","nv002@othu.test","nv003@othu.test","nv004@othu.test","nv005@othu.test"],"subject":"r","body":"r"}')
done
[[ "$codes" == *429* ]] && ok "giới hạn người nhận mỗi phút (429)" || bad "giới hạn: $codes"

echo "$pass đạt, $fail lỗi"
[ "$fail" = 0 ]
