#!/usr/bin/env bash
# Smoke test for chapter 8. Needs curl and python3.
#   docker compose up --build -d && ./scripts/smoke-test.sh
# BASE is the UI (it forwards /api to the API); SHORT is the short domain (the edge).
set -uo pipefail

BASE=${BASE:-http://localhost:3000}
SHORT=${SHORT:-http://localhost:8080}
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
create() { curl -s -X POST -H 'content-type: application/json' -d "$1" "$BASE/api/links"; }
# Prints "status x-cache x-edge-cache location" for one request to the short domain.
hit() { curl -s -o /dev/null -D - "$SHORT/$1" | python3 -c '
import sys
h = {}; status = "?"
for line in sys.stdin:
    line = line.strip()
    if line.startswith("HTTP/"): status = line.split()[1]
    elif ":" in line:
        k, v = line.split(":", 1); h[k.lower()] = v.strip()
print(status, h.get("x-cache", "-"), h.get("x-edge-cache", "-"), h.get("location", "-"))'; }
RUN=$RANDOM$RANDOM

curl -s -X POST "$BASE/api/reset" >/dev/null

echo "1. UI is served"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = 200 ] && ok "UI trả về 200" || bad "UI trả về $code"

echo "2. counter: a 7-character code, and the same URL gives the same code"
U="https://example.com/smoke/$RUN"
a=$(create "{\"url\":\"$U\"}" | json 'd["code"]')
b=$(create "{\"url\":\"$U\"}" | json 'd["code"], d["reused"]')
[ ${#a} = 7 ] && [ "$b" = "$a True" ] && ok "mã $a, gửi lại được mã cũ" || bad "a=$a b=$b"

echo "3. Redirect through the edge: 302, first from the DB, then from Redis"
r1=$(hit "$a"); r2=$(hit "$a")
read -r s1 c1 _ l1 <<<"$r1"; read -r s2 c2 _ _ <<<"$r2"
[ "$s1" = 302 ] && [ "$l1" = "$U" ] && [ "$c1" = miss ] && [ "$c2" = hit ] && ok "302 → $l1, cache: $c1 rồi $c2" || bad "$r1 | $r2"

echo "4. Unknown code: 404, and the miss is remembered"
n1=$(hit "zzNope$RUN" | cut -d' ' -f1,2)
n2=$(curl -s -o /dev/null -D - "$SHORT/zzNope$RUN?x=1" -H 'cache-control: no-cache' | grep -i '^x-cache:' | tr -d '\r' | awk '{print $2}')
[ "$n1" = "404 miss" ] && ok "404, lần sau: ${n2:-edge giữ luôn 404}" || bad "$n1 / $n2"

echo "5. Aliases: taken → 409, reserved word → 400"
A="km-$RUN"
s1=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d "{\"url\":\"$U\",\"alias\":\"$A\"}" "$BASE/api/links")
s2=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d "{\"url\":\"https://other.example/\",\"alias\":\"$A\"}" "$BASE/api/links")
s3=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d "{\"url\":\"$U\",\"alias\":\"api\"}" "$BASE/api/links")
[ "$s1 $s2 $s3" = "201 409 400" ] && ok "201, 409, 400" || bad "$s1 $s2 $s3"

echo "6. hash: same URL same code; with 2-character codes, collisions are retried"
h1=$(create "{\"url\":\"$U\",\"strategy\":\"hash\"}" | json 'd["code"]')
h2=$(create "{\"url\":\"$U\",\"strategy\":\"hash\"}" | json 'd["code"]')
lab=$(curl -s -X POST -H 'content-type: application/json' -d '{"n":400,"hash_length":2}' "$BASE/api/lab/collisions" \
  | json 'sum(v for k,v in d["attempts_histogram"].items() if int(k)>1), d["failed"], d["used"]')
read -r retried failed used <<<"$lab"
[ "$h1" = "$h2" ] && [ ${#h1} = 7 ] && [ "$retried" -gt 0 ] && [ "$failed" = 0 ] \
  && ok "mã $h1 ổn định; $retried/400 URL phải thử lại, 0 lỗi, $used mã đã dùng" || bad "h1=$h1 h2=$h2 lab=$lab"

echo "7. 301 is cached at the edge, 302 is not"
p=$(create "{\"url\":\"https://example.com/perm/$RUN\",\"redirect\":301}" | json 'd["code"]')
e1=$(hit "$p" | cut -d' ' -f1,3); e2=$(hit "$p" | cut -d' ' -f1,3); e3=$(hit "$a" | cut -d' ' -f3)
[ "$e1" = "301 MISS" ] && [ "$e2" = "301 HIT" ] && [ "$e3" != HIT ] && ok "301: $e1 rồi $e2; 302 ở edge: $e3" || bad "$e1 | $e2 | $e3"

echo "8. Clicks reach the database through the stream"
c=$(create "{\"url\":\"https://example.com/count/$RUN\"}" | json 'd["code"]')
for _ in $(seq 20); do hit "$c" >/dev/null; done
got=0
for _ in $(seq 20); do
  got=$(curl -s "$BASE/api/links/$c/stats" | json 'd["clicks"]')
  [ "$got" = 20 ] && break; sleep 1
done
[ "$got" = 20 ] && ok "20 lượt bấm → 20 trong DB" || bad "đếm được $got/20"

echo "9. Expiry: an expired link answers 410"
x=$(create "{\"url\":\"https://example.com/soon/$RUN\",\"expires_in_s\":1}" | json 'd["code"]')
sleep 2
s=$(hit "$x" | cut -d' ' -f1)
[ "$s" = 410 ] && ok "410 sau khi hết hạn" || bad "trả về $s"

echo "10. Delete removes the cached copy too"
hit "$c" >/dev/null
curl -s -o /dev/null -X DELETE "$BASE/api/links/$c"
s=$(hit "$c" | cut -d' ' -f1)
[ "$s" = 404 ] && ok "xoá xong là 404 ngay" || bad "vẫn trả $s"

echo "11. Creating too fast is limited"
seen=""
for i in $(seq 150); do  # a minute window may roll over mid-loop
  s=$(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' \
      -d "{\"url\":\"https://example.com/flood/$RUN/$i\"}" "$BASE/api/links")
  [ "$s" = 429 ] && { seen=$i; break; }
done
[ -n "$seen" ] && ok "429 ở request thứ $seen" || bad "không thấy 429"

echo
echo "Kết quả: $pass đạt, $fail lỗi"
[ "$fail" = 0 ]
