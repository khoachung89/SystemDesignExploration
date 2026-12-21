#!/usr/bin/env bash
# Kiểm tra nhanh: UI → nginx → gateway (2 bản) → Redis → upstream.
# Dùng: ./scripts/smoke-test.sh     (mặc định WEB_URL=http://localhost:3000)
set -uo pipefail
WEB_URL="${WEB_URL:-http://localhost:3000}"
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
code() { curl -s -o /dev/null -w '%{http_code}' "$@"; }
# Ghi lại mã trạng thái của N request liên tiếp, ví dụ "200 200 429"
burst() { local n=$1; shift; for _ in $(seq "$n"); do printf '%s ' "$(code "$@")"; done; }

echo "Smoke test chương 4 tại $WEB_URL"

[[ $(code "$WEB_URL/") == 200 ]] && ok "UI trả 200" || bad "UI không trả 200"
curl -sf "$WEB_URL/admin/rules" | grep -q '"rules"' && ok "Đọc được luật qua /admin/rules" || bad "/admin/rules lỗi"
curl -sf -X POST "$WEB_URL/admin/reset" >/dev/null && ok "Xoá bộ đếm" || bad "Không xoá được bộ đếm"

r=$(burst 7 "$WEB_URL/api/fixed/demo")
[[ $r == "200 200 200 200 200 429 429 " ]] && ok "Fixed window: 5 qua, 2 bị chặn ($r)" || bad "Fixed window: $r"

h=$(curl -s -D - -o /dev/null "$WEB_URL/api/fixed/demo")
grep -qi '^retry-after:' <<<"$h" && grep -qi '^ratelimit-remaining: 0' <<<"$h" && ok "429 có Retry-After và RateLimit-Remaining" || bad "Thiếu header chuẩn"

r=$(burst 7 -H 'x-api-key: demo-pro' "$WEB_URL/api/sliding-log/demo")
[[ $r != *429* ]] && ok "API key gói pro (×5) không bị chặn sau 7 request" || bad "Gói pro bị chặn: $r"

r=$(burst 6 -H 'x-forwarded-for: 1.2.3.4' "$WEB_URL/api/token-bucket/demo"; burst 2 -H 'x-forwarded-for: 5.6.7.8' "$WEB_URL/api/token-bucket/demo")
[[ $r == *429* ]] && ok "Giả mạo X-Forwarded-For không lách được giới hạn theo IP" || bad "Đổi X-Forwarded-For lách được giới hạn: $r"

t0=$(date +%s%3N)
for _ in 1 2 3; do curl -s -o /dev/null "$WEB_URL/api/leaky-bucket/demo" & done; wait
t=$(( $(date +%s%3N) - t0 ))
(( t >= 1800 )) && ok "Leaky bucket giãn 3 request ra ~2 giây (${t} ms)" || bad "Leaky bucket không giãn (${t} ms)"

inst=$(for _ in $(seq 8); do curl -s -D - -o /dev/null "$WEB_URL/api/other/x" | grep -i '^x-gateway-instance' ; done | sort -u | wc -l)
(( inst >= 2 )) && ok "Request được chia cho $inst gateway" || echo "  ⚠️  Chỉ thấy $inst gateway (bình thường nếu chạy 1 bản)"

echo; echo "Kết quả: $pass đạt, $fail lỗi"
[[ $fail -eq 0 ]]
