#!/usr/bin/env bash
# Kiểm tra nhanh toàn bộ đường đi: trình duyệt → Next.js → API Python → PostgreSQL / Redis.
# Dùng: ./scripts/smoke-test.sh            (mặc định WEB_URL=http://localhost:3000)
set -euo pipefail
WEB_URL="${WEB_URL:-http://localhost:3000}"
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
need() { command -v "$1" >/dev/null || { echo "Cần cài $1"; exit 2; }; }
need curl; need python3

echo "Smoke test chương 2 tại $WEB_URL"

for p in / /benchmark /cheatsheet; do
  code=$(curl -s -o /dev/null -w '%{http_code}' "$WEB_URL$p")
  [[ $code == 200 ]] && ok "Trang $p trả 200" || bad "Trang $p trả $code"
done

presets=$(curl -sf "$WEB_URL/api/presets" || true)
n=$(python3 -c 'import json,sys; print(len(json.loads(sys.stdin.read() or "{}")))' <<<"$presets")
[[ $n -ge 3 ]] && ok "Proxy /api/presets: $n hệ thống mẫu" || bad "Proxy /api/presets không trả dữ liệu"

chat=$(python3 -c 'import json,sys; print(json.dumps(json.loads(sys.stdin.read())["chat"]))' <<<"$presets")
est=$(curl -sf -X POST "$WEB_URL/api/estimate" -H 'content-type: application/json' -d "$chat" || true)
steps=$(python3 -c 'import json,sys; print(len(json.loads(sys.stdin.read() or "{}").get("steps",[])))' <<<"$est")
[[ $steps -ge 10 ]] && ok "Ước lượng 'chat': $steps bước" || bad "Ước lượng 'chat' lỗi"

y=$(curl -sf "$WEB_URL/api/availability" | python3 -c 'import json,sys; r=[x for x in json.load(sys.stdin) if x["nines"]==3][0]; print(r["year"]["human"])' || true)
[[ -n $y ]] && ok "3 số 9 cho phép chết $y/năm" || bad "Bảng độ sẵn sàng lỗi"

id=$(curl -sf -X POST "$WEB_URL/api/scenarios" -H 'content-type: application/json' -d "$chat" | python3 -c 'import json,sys; print(json.load(sys.stdin)["id"])' || true)
if [[ -n $id ]] && curl -sf "$WEB_URL/api/scenarios" | grep -q "\"id\":$id"; then
  ok "Lưu kịch bản vào PostgreSQL (id=$id)"
  code=$(curl -s -o /dev/null -w '%{http_code}' -X DELETE "$WEB_URL/api/scenarios/$id")
  [[ $code == 204 ]] && ok "Xoá kịch bản" || bad "Xoá kịch bản trả $code"
else
  bad "Lưu kịch bản lỗi"
fi

bench=$(curl -sf -X POST "$WEB_URL/api/benchmark?scale=0.05" || true)
summary=$(python3 - "$bench" <<'PY'
import json, sys
try:
    r = {x["key"]: x for x in json.loads(sys.argv[1])["results"]}
except Exception:
    print(""); sys.exit()
errs = [k for k, v in r.items() if "error" in v]
print(f'{len(r)} phép đo, lỗi: {",".join(errs) or "không"}; redis_ping p50={r["redis_ping"]["p50_ns"]/1000:.0f}µs, pg_scan p50={r["pg_scan"]["p50_ns"]/1e6:.1f}ms')
PY
)
[[ $summary == *"lỗi: không"* ]] && ok "Đo thực tế: $summary" || bad "Đo thực tế: ${summary:-không chạy được}"

echo; echo "Kết quả: $pass đạt, $fail lỗi"
[[ $fail -eq 0 ]]
