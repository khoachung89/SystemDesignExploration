#!/usr/bin/env bash
# Smoke test for chapter 13. Needs curl and python3.
#   docker compose up --build -d && ./scripts/smoke-test.sh
# Takes about 40 seconds: it waits for the aggregator and a snapshot build.
set -uo pipefail

BASE=${BASE:-http://localhost:3000}
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
get() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
post() { curl -s -X POST -H 'content-type: application/json' -d "$2" "$BASE$1"; }
enc() { python3 -c "import urllib.parse,sys; print(urllib.parse.quote(sys.argv[1]))" "$1"; }
top() { curl -s "$BASE/api/suggest?q=$(enc "$1")&limit=${2:-5}" | get '"|".join(i["text"] for i in d["items"])'; }

echo "1. UI, collector and gateway answer"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = 200 ] && ok "UI trả về 200" || bad "UI trả về $code"
post /api/reset '{}' >/dev/null
v=$(curl -s "$BASE/api/pipeline" | get 'd["snapshot"]["version"]')
[ -n "$v" ] && ok "có snapshot v$v sau khi gieo dữ liệu" || bad "chưa có snapshot"
for _ in $(seq 1 20); do
  sv=$(curl -s "$BASE/api/suggest/stats" | get 'min(s.get("version",0) for s in d["shards"])')
  [ "${sv:-0}" -ge "${v:-1}" ] && break; sleep 1
done
[ "${sv:-0}" -ge "${v:-1}" ] && ok "cả hai shard đã tải snapshot v$sv" || bad "shard còn ở v$sv"

echo "2. Suggestions"
r=$(top "ha")
[[ "$r" == *"hà nội"* ]] && ok "“ha” gợi ý có “hà nội” (không cần gõ dấu)" || bad "“ha” → $r"
s0=$(curl -s "$BASE/api/suggest?q=an" | get 'd["shard"]'); s1=$(curl -s "$BASE/api/suggest?q=zz" | get 'd.get("shard","")')
[ "$s0" != "$s1" ] && ok "chữ đầu khác nhau đi tới shard khác nhau ($s0, $s1)" || bad "cùng shard: $s0 $s1"
h=$(curl -s -o /dev/null -D - "$BASE/api/suggest?q=$(enc "go")" | tr -d '\r' | grep -i '^x-cache' | tail -1)
h2=$(curl -s -o /dev/null -D - "$BASE/api/suggest?q=$(enc "go")" | tr -d '\r' | grep -i '^x-cache' | tail -1)
[[ "$h2" == *HIT* ]] && ok "lần hỏi thứ hai trúng cache gateway" || bad "cache: '$h' rồi '$h2'"
n=$(curl -s "$BASE/api/suggest?q=" | get 'len(d["items"])')
[ "$n" = 0 ] && ok "ô trống không có gợi ý" || bad "ô trống trả về $n"

echo "3. A new trend reaches the suggestions after aggregation and a rebuild"
term="smoke test xu huong $(date +%s)"
post /api/search "{\"q\":\"$term\",\"times\":800}" >/dev/null
found=0
for _ in $(seq 1 40); do
  post /api/rebuild '{}' >/dev/null
  sleep 2
  [[ "$(top "smoke test xu" 3)" == *"$term"* ]] && { found=1; break; }
done
[ $found = 1 ] && ok "truy vấn mới lên gợi ý" || bad "không thấy '$term'"

echo "4. Rare queries and blocked words stay out"
post /api/search '{"q":"zxqv typo hiếm gặp"}' >/dev/null; sleep 3; post /api/rebuild '{}' >/dev/null; sleep 4
[ -z "$(top "zxqv")" ] && ok "truy vấn 1 lượt không được gợi ý" || bad "truy vấn hiếm lọt vào"
post /api/blocklist '{"term":"homestay"}' >/dev/null; sleep 4
[[ "$(top "ha noi h" 10)" != *homestay* ]] && ok "từ bị chặn biến mất khỏi gợi ý" || bad "vẫn thấy homestay"
post /api/blocklist '{"term":"homestay","blocked":false}' >/dev/null

echo
echo "Kết quả: $pass đạt, $fail lỗi"
[ $fail = 0 ]
