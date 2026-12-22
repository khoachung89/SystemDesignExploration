#!/usr/bin/env bash
# Smoke test for chapter 11. Needs curl and python3.
#   docker compose up --build -d && ./scripts/smoke-test.sh
# BASE is the UI (nginx forwards /api to the API replicas).
set -uo pipefail

BASE=${BASE:-http://localhost:3000}
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
get() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
post() { curl -s -X POST -H 'content-type: application/json' -d "$2" "$BASE$1"; }
token() { post /api/login "{\"user_id\":$1}" | get 'd["token"]'; }
feed() { curl -s "$BASE/api/feed?limit=${2:-50}" -H "authorization: Bearer $1"; }
mode() { post /api/config "{\"mode\":\"$1\"}" >/dev/null; }

echo "1. UI is served and /api reaches the API"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = 200 ] && ok "UI trả về 200" || bad "UI trả về $code"
post /api/reset '{}' >/dev/null
bots=$(curl -s "$BASE/api/meta" | get 'd["bots"]')
[ "${bots:-0}" -gt 0 ] && ok "đã có dữ liệu mẫu: $bots bot" || bad "meta: bots=$bots"

TA=$(token 1); TB=$(token 2); TM=$(token 5)

echo "2. Reading needs a valid token"
c1=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/feed")
c2=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/feed" -H "authorization: Bearer 6.${TA#*.}")
[ "$c1$c2" = 401401 ] && ok "không token / token giả đều bị chặn (401)" || bad "$c1 $c2"

echo "3. A new post shows up in a follower's feed (hybrid, normal author = push)"
mode hybrid
feed "$TA" >/dev/null   # An's feed is now cached
pid=$(curl -s -X POST -H 'content-type: application/json' -H "authorization: Bearer $TB" -d '{"body":"smoke: chào An"}' "$BASE/api/posts" | get 'd["id"]')
found=0
for _ in $(seq 1 20); do
  feed "$TA" 5 | get "int(any(i['id']==$pid for i in d['items']))" | grep -q 1 && { found=1; break; }
  sleep 0.25
done
[ $found = 1 ] && ok "bài #$pid của Bình đã vào feed của An" || bad "không thấy bài #$pid"

echo "4. Celebrity in hybrid mode: no fanout, readers pull it"
e=$(post /api/bench/publish '{"author_id":6,"body":"smoke: sao đăng"}')
w=$(echo "$e" | get 'd["writes"]'); s=$(echo "$e" | get 'd["skipped"] is not None'); cp=$(echo "$e" | get 'd["post"]')
[ "$w$s" = 0True ] && ok "bài #$cp không chép vào feed nào" || bad "$e"
got=$(feed "$TA" 5 | get "int(any(i['id']==$cp for i in d['items']))")
[ "$got" = 1 ] && ok "An vẫn thấy bài (kéo lúc đọc)" || bad "An không thấy bài #$cp"

echo "5. Push mode: the same post is copied to every follower that has a cached feed"
mode push
e=$(post /api/bench/publish '{"author_id":6,"body":"smoke: đẩy"}')
w=$(echo "$e" | get 'd["writes"]'); warm=$(curl -s "$BASE/api/stats" | get 'd["warm_bots"]')
[ "$w" -ge "$warm" ] && [ "$w" -gt 0 ] && ok "ghi vào $w feed ($warm bot đang hoạt động), $(echo "$e" | get 'd["chunks"]') job, $(echo "$e" | get 'd["ms"]') ms" || bad "$e"

echo "6. Pull is slower than push for someone who follows many people"
pp=$(post /api/bench/read '{"n":20,"user_id":5}' | get 'd["p50"]')
mode pull
pl=$(post /api/bench/read '{"n":20,"user_id":5}' | get 'd["p50"]')
python3 -c "import sys; sys.exit(0 if $pl > $pp else 1)" && ok "Mai (theo dõi 505 người): push p50 ${pp} ms, pull p50 ${pl} ms" || bad "push $pp, pull $pl"

echo "7. Unfollow removes posts, follow brings them back"
mode hybrid
TA=$(token 1)
n0=$(feed "$TA" 100 | get "sum(1 for i in d['items'] if i['author']['id']==3)")
curl -s -X DELETE "$BASE/api/follow/3" -H "authorization: Bearer $TA" >/dev/null
n1=$(feed "$TA" 100 | get "sum(1 for i in d['items'] if i['author']['id']==3)")
curl -s -X POST "$BASE/api/follow/3" -H "authorization: Bearer $TA" >/dev/null
n2=$(feed "$TA" 100 | get "sum(1 for i in d['items'] if i['author']['id']==3)")
[ "$n1" = 0 ] && [ "$n2" = "$n0" ] && [ "$n0" -gt 0 ] && ok "bài của Chi: $n0 → $n1 → $n2" || bad "$n0 → $n1 → $n2"

echo "8. Likes count once per person"
l=$(for _ in 1 2; do curl -s -X POST "$BASE/api/posts/$pid/like" -H "authorization: Bearer $TM" | get 'd["likes"]'; done | tail -1)
[ "$l" = 1 ] && ok "thích 2 lần vẫn tính 1" || bad "likes=$l"

echo "9. Paging with a cursor never repeats a post"
p1=$(feed "$TA" 5 | get '",".join(str(i["id"]) for i in d["items"]) + " " + (d["next_cursor"] or "")')
cur=${p1#* }; ids1=${p1% *}
ids2=$(curl -s "$BASE/api/feed?limit=5&cursor=$cur" -H "authorization: Bearer $TA" | get '",".join(str(i["id"]) for i in d["items"])')
python3 -c "a=set('$ids1'.split(',')); b=set('$ids2'.split(',')); import sys; sys.exit(0 if a and b and not a&b else 1)" && ok "trang 1: $ids1 · trang 2: $ids2" || bad "$ids1 / $ids2"

echo "10. Posting is rate-limited per user"
codes=$(for i in 1 2 3 4 5 6; do curl -s -o /dev/null -w '%{http_code} ' -X POST -H 'content-type: application/json' -H "authorization: Bearer $(token 4)" -d "{\"body\":\"spam $i\"}" "$BASE/api/posts"; done)
echo "$codes" | grep -q 429 && ok "bài thứ 6 trong 10 giây bị 429 ($codes)" || bad "$codes"

echo "11. Requests are spread over the API replicas"
hosts=$(for _ in $(seq 1 10); do curl -s -o /dev/null -D - "$BASE/api/config" | tr -d '\r' | awk -F': ' 'tolower($1)=="x-served-by"{print $2}'; done | sort -u | wc -l)
[ "$hosts" -ge 2 ] && ok "$hosts replica trả lời" || bad "chỉ $hosts replica trả lời"

echo
echo "Kết quả: $pass đạt, $fail lỗi"
[ $fail = 0 ]
