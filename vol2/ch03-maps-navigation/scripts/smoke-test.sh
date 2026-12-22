#!/usr/bin/env bash
# Quick end-to-end check through the web entry point. Usage: BASE=http://localhost:3000 ./scripts/smoke-test.sh
set -u
BASE=${BASE:-http://localhost:3000}
ok=0; bad=0
pass() { echo "  ✓ $1"; ok=$((ok+1)); }
fail() { echo "  ✗ $1"; bad=$((bad+1)); }
check() { if eval "$2" >/dev/null 2>&1; then pass "$1"; else fail "$1"; fi; }
j() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

echo "Lối Đi smoke test against $BASE"
check "trang web trả về 200" "curl -sf $BASE/ | grep -q 'Lối Đi'"

M=$(curl -sf $BASE/v1/manifest)
check "manifest có ô dữ liệu" "[ \$(echo '$M' | j 'd[\"tiles\"]') -gt 10 ]"

S=$(curl -sf "$BASE/api/search?q=hoa%20sua")
check "tìm 'hoa sua' ra tên có dấu" "echo '$S' | grep -q 'Hoa Sữa'"

R=$(curl -sf "$BASE/v1/route?from=21.01,105.80&to=21.05,105.88&traffic=1")
check "tìm đường A→B có kết quả" "[ \$(echo '$R' | j 'int(d[\"distance_m\"])') -gt 1000 ]"

EDGES=$(echo "$R" | j 'json.dumps({"edges": d["edges"]})')
E=$(curl -sf -XPOST -H 'content-type: application/json' -d "$EDGES" $BASE/v1/eta)
check "tính lại thời gian cho cùng đường đi" "[ \$(echo '$E' | j 'int(d[\"duration_s\"])') -gt 0 ]"

X=12$(date +%N | cut -c1-3)
curl -s -o /dev/null "$BASE/tiles/14/13010/7213.png?x=$X"
check "ô bản đồ lần hai lấy từ cache nginx" "curl -sI $BASE/tiles/14/13010/7213.png | grep -qi 'X-Cache-Status: HIT'"

NOW=$(date +%s)
check "gửi điểm GPS được nhận (202)" "[ \$(curl -s -o /dev/null -w '%{http_code}' -XPOST -H 'content-type: application/json' -d '{\"driver\":\"smoke\",\"points\":[{\"lat\":21.03,\"lng\":105.84,\"t\":$NOW}]}' $BASE/v1/locations) = 202 ]"

I=$(curl -sf -XPOST -H 'content-type: application/json' -d '{"lat":21.03,"lng":105.84,"radius_m":300,"minutes":1}' $BASE/api/incidents | j 'd["id"]')
check "tạo rồi gỡ vùng kẹt" "[ -n '$I' ] && [ \$(curl -s -o /dev/null -w '%{http_code}' -XDELETE $BASE/api/incidents/$I) = 204 ]"

check "toạ độ sai trả về 400" "[ \$(curl -s -o /dev/null -w '%{http_code}' '$BASE/v1/route?from=abc&to=21,105') = 400 ]"
check "điểm ngoài thành phố trả về 404" "[ \$(curl -s -o /dev/null -w '%{http_code}' '$BASE/v1/route?from=10.0,106.0&to=21.03,105.84') = 404 ]"

echo "$ok passed, $bad failed"
[ "$bad" -eq 0 ]
