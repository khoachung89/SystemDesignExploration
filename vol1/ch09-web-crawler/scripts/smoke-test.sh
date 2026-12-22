#!/usr/bin/env bash
# Smoke test for chapter 9. Needs curl and python3.
#   docker compose up --build -d && ./scripts/smoke-test.sh
# BASE is the UI (it forwards /api to the crawler API).
set -uo pipefail

BASE=${BASE:-http://localhost:3000}
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
status() { curl -s "$BASE/api/status"; }
get() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

echo "1. UI is served"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = 200 ] && ok "UI trả về 200" || bad "UI trả về $code"

echo "2. Reset, then seed the six sample sites"
curl -s -X POST "$BASE/api/reset" >/dev/null
added=$(curl -s -X POST -H 'content-type: application/json' -d '{}' "$BASE/api/seed" | get 'len(d["added"])')
[ "$added" = 6 ] && ok "6 URL gốc vào frontier" || bad "added=$added"

echo "3. Wait until the frontier is empty (slow.test alone needs ~14 s)"
for i in $(seq 1 90); do
  left=$(status | get 'd["frontier_total"] + sum(1 for h in d["hosts"] if h["busy"])')
  [ "$left" = 0 ] && [ "$i" -gt 3 ] && break
  sleep 1
done
S=$(status)
stored=$(echo "$S" | get 'd["stats"].get("outcome:stored", 0)')
[ "$left" = 0 ] && [ "$stored" -ge 150 ] && ok "frontier rỗng sau ${i}s, lưu $stored trang" || bad "còn $left URL, lưu $stored"

echo "4. robots.txt: nothing under /cart/ or /search was fetched from shop.test"
pages=$(curl -s "$BASE/api/pages?host=shop.test&limit=500")
bad_paths=$(echo "$pages" | get 'sum(1 for p in d if p["outcome"] != "robots" and ("/cart/" in p["url"] or "/search" in p["url"]))')
blocked=$(echo "$pages" | get 'sum(1 for p in d if p["outcome"] == "robots")')
[ "$bad_paths" = 0 ] && [ "$blocked" -gt 0 ] && ok "$blocked URL bị robots chặn, không tải trang nào bị cấm" || bad "tải nhầm $bad_paths, chặn $blocked"

echo "5. URL normalization: no utm_*, no #fragment, no upper-case host stored"
dirty=$(curl -s "$BASE/api/pages?limit=500" | get 'sum(1 for p in d if "utm_" in p["url"] or "#" in p["url"] or p["url"] != p["url"].split("://")[0] + "://" + p["url"].split("://")[1].split("/")[0].lower() + p["url"][len(p["url"].split("://")[0]) + 3 + len(p["url"].split("://")[1].split("/")[0]):])')
[ "$dirty" = 0 ] && ok "mọi URL đã chuẩn hoá" || bad "$dirty URL chưa chuẩn hoá"

echo "6. Content dedup: the mirror site is recognised as duplicate content"
dup=$(echo "$S" | get 'sum(h["duplicate"] for h in d["hosts"] if h["host"] in ("blog.test", "mirror.test"))')
[ "$dup" -ge 20 ] && ok "$dup trang blog/mirror bị đánh dấu trùng nội dung" || bad "chỉ $dup trang trùng"

echo "7. Politeness: no host was hit faster than its Crawl-delay"
P=$(curl -s "$BASE/api/politeness")
fast=$(echo "$P" | get 'sum(h["too_fast"] for h in d["hosts"])')
slow=$(echo "$P" | get 'next((round(h["min_gap_ms"] or 0) for h in d["hosts"] if h["host"] == "slow.test"), 0)')
[ "$fast" = 0 ] && [ "$slow" -ge 1000 ] && ok "0 lần quá nhanh; slow.test cách nhau ít nhất ${slow} ms" || bad "too_fast=$fast slow=$slow"

echo "8. Trap: the endless calendar on trap.test was cut off"
trap_n=$(echo "$S" | get 'next((h["fetched"] for h in d["hosts"] if h["host"] == "trap.test"), 0)')
[ "$trap_n" -gt 0 ] && [ "$trap_n" -le 200 ] && ok "trap.test dừng ở $trap_n trang" || bad "trap.test=$trap_n"

echo "9. Seeding the same URLs again adds nothing (Bloom filter)"
again=$(curl -s -X POST -H 'content-type: application/json' -d '{}' "$BASE/api/seed" | get 'len(d["added"])')
[ "$again" = 0 ] && ok "gieo lại: 0 URL mới" || bad "gieo lại thêm $again"

echo "10. Both crawlers did work"
workers=$(curl -s "$BASE/api/pages?limit=500" | get 'len({p["worker"] for p in d})')
[ "$workers" -ge 2 ] && ok "$workers crawler cùng chia việc" || bad "chỉ $workers crawler"

echo
echo "Kết quả: $pass đạt, $fail lỗi"
[ "$fail" = 0 ]
