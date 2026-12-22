#!/usr/bin/env bash
# Smoke test for chapter 14. Needs curl, python3 and ffmpeg on this machine
# (ffmpeg only to make a small test clip).
# BASE defaults to the compose UI port.
set -euo pipefail
BASE=${BASE:-http://localhost:3000}
pass=0; fail=0
ok()  { echo "  ok   $1"; pass=$((pass+1)); }
bad() { echo "  FAIL $1"; fail=$((fail+1)); }
js()  { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

echo "1. API is up"
curl -fs "$BASE/api/config" >/dev/null && ok "GET /api/config" || bad "GET /api/config"

echo "2. Demo videos get processed (can take a minute on first start)"
for i in $(seq 90); do
  n=$(curl -fs "$BASE/api/videos" | js "len(d['items'])" 2>/dev/null || echo 0)
  [ "$n" -ge 1 ] && break; sleep 2
done
[ "${n:-0}" -ge 1 ] && ok "$n ready video(s)" || bad "no video became ready"

echo "3. Upload a 6 second clip in parts, sending the second part twice"
ffmpeg -v error -y -f lavfi -t 6 -i "testsrc2=size=640x360:rate=25" -f lavfi -t 6 -i "sine=frequency=500" \
  -c:v libx264 -preset ultrafast -pix_fmt yuv420p -c:a aac -shortest "$tmp/clip.mp4"
size=$(stat -c %s "$tmp/clip.mp4" 2>/dev/null || stat -f %z "$tmp/clip.mp4")
resp=$(curl -fs -XPOST "$BASE/api/videos" -H 'content-type: application/json' \
  -d "{\"title\":\"smoke test\",\"channel\":\"smoke\",\"filename\":\"clip.mp4\",\"size\":$size}")
vid=$(echo "$resp" | js "d['video']['id']")
start=$(echo "$resp" | js "d['upload']['start_url']")
uid=$(curl -fs -XPOST "$BASE$start" | js "d['upload_id']")
split -b 65536 -d -a 4 "$tmp/clip.mp4" "$tmp/part-"
n=0; for p in "$tmp"/part-*; do n=$((n+1)); curl -fs -XPUT --data-binary @"$p" "$BASE/storage/uploads/$uid/parts/$n" >/dev/null; done
curl -fs -XPUT --data-binary @"$tmp/part-0001" "$BASE/storage/uploads/$uid/parts/2" >/dev/null
have=$(curl -fs "$BASE/storage/uploads/$uid" | js "len(d['parts'])")
[ "$have" = "$n" ] && ok "store has $have/$n parts" || bad "store has $have/$n parts"
got=$(curl -fs -XPOST "$BASE/storage/uploads/$uid/complete" -H 'content-type: application/json' -d "{\"parts\":$n}" | js "d['size']")
[ "$got" = "$size" ] && ok "assembled $got bytes" || bad "assembled $got bytes, expected $size"

echo "4. Processing graph finishes"
for i in $(seq 90); do
  st=$(curl -fs "$BASE/api/videos/$vid" | js "d['video']['status']")
  [ "$st" = ready ] || [ "$st" = failed ] && break; sleep 1
done
[ "$st" = ready ] && ok "video $vid is ready" || bad "video $vid is $st"
skipped=$(curl -fs "$BASE/api/videos/$vid" | js "[t['name'] for t in d['tasks'] if t['status']=='skipped']")
[ "$skipped" = "['r720']" ] && ok "720p skipped for a 360p source" || bad "skipped: $skipped"

echo "5. Playback through the CDN path"
master=$(curl -fs "$BASE/cdn/v/$vid/master.m3u8")
echo "$master" | grep -q "240p/index.m3u8" && echo "$master" | grep -q "360p/index.m3u8" && ok "master lists 240p and 360p" || bad "master playlist"
seg="$BASE/cdn/v/$vid/360p/seg_0000.ts"
curl -fs -o /dev/null "$seg"
c=$(curl -fs -o /dev/null -D - "$seg" | tr -d '\r' | awk -F': ' 'tolower($1)=="x-cache-status"{print $2}')
[ "$c" = HIT ] && ok "second segment request is a cache HIT" || bad "cache status: $c"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/storage/b/raw/v/$vid/source.mp4")
[ "$code" = 403 ] && ok "raw upload is not readable without a signed link" || bad "raw read gave $code"

echo "6. Views are counted in Redis and flushed to PostgreSQL"
for i in 1 2 3; do curl -fs -XPOST "$BASE/api/videos/$vid/view" >/dev/null; done
sleep 7
views=$(curl -fs "$BASE/api/videos/$vid" | js "d['video']['views']")
[ "$views" = 3 ] && ok "3 views stored" || bad "views = $views"

echo "7. Delete removes metadata and files"
curl -fs -XDELETE "$BASE/api/videos/$vid" >/dev/null
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/videos/$vid")
[ "$code" = 404 ] && ok "video $vid deleted" || bad "after delete: $code"

echo; echo "passed $pass, failed $fail"
[ "$fail" = 0 ]
