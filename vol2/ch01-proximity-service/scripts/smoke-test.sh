#!/usr/bin/env bash
# Smoke test through the web entry point. Usage: BASE=http://localhost:3000 ./scripts/smoke-test.sh
set -u
BASE=${BASE:-http://localhost:3000}
ok=0; bad=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; ok=$((ok+1)); else echo "BAD  $1 (got '$2', want '$3')"; bad=$((bad+1)); fi; }
j() { python3 -c "import sys,json; d=json.load(sys.stdin); print(eval(sys.argv[1], {}, {'d': d}))" "$1"; }

check "web page" "$(curl -s -o /dev/null -w '%{http_code}' $BASE/)" 200
check "categories" "$(curl -s $BASE/api/categories | j 'len(d)')" 6

# Central Hanoi: all three ways must return the same places in the same order.
Q="lat=21.0285&lng=105.8542&radius=800&limit=20"
G=$(curl -s "$BASE/v1/nearby?$Q&algo=geohash" | j '[p["id"] for p in d["results"]]')
T=$(curl -s "$BASE/v1/nearby?$Q&algo=quadtree" | j '[p["id"] for p in d["results"]]')
S=$(curl -s "$BASE/api/places/sql-nearby?$Q" | j '[p["id"] for p in d["results"]]')
check "geohash finds 20" "$(echo "$G" | python3 -c 'import sys,ast; print(len(ast.literal_eval(sys.stdin.read())))')" 20
check "quadtree = geohash" "$T" "$G"
check "sql = geohash" "$S" "$G"
check "results sorted and inside radius" "$(curl -s "$BASE/v1/nearby?$Q" | j 'all(a["distance_m"] <= b["distance_m"] for a, b in zip(d["results"], d["results"][1:])) and all(p["distance_m"] <= 800 for p in d["results"])')" True

# Owner adds a place far from anything, it shows up in search within a few seconds.
NEW=$(curl -s -XPOST $BASE/api/places -H 'content-type: application/json' \
  -d '{"name":"Quán thử nghiệm","category":"an-uong","lat":15.123456,"lng":107.654321,"rating":4.2}')
ID=$(echo "$NEW" | j 'd["id"]')
seen=no
for _ in $(seq 1 50); do
  n=$(curl -s "$BASE/v1/nearby?lat=15.123456&lng=107.654321&radius=30&algo=geohash" | j 'len(d["results"])')
  [ "$n" = "1" ] && { seen=yes; break; }; sleep 0.1
done
check "new place visible to geohash search" "$seen" yes
check "details: miss then hit" "$(curl -s $BASE/api/places/$ID | j 'd["cache"]') $(curl -s $BASE/api/places/$ID | j 'd["cache"]')" "miss hit"

curl -s -o /dev/null -XPATCH $BASE/api/places/$ID -H 'content-type: application/json' -d '{"lat":15.2,"lng":107.7}'
moved=no
for _ in $(seq 1 50); do
  a=$(curl -s "$BASE/v1/nearby?lat=15.123456&lng=107.654321&radius=30" | j 'len(d["results"])')
  b=$(curl -s "$BASE/v1/nearby?lat=15.2&lng=107.7&radius=30" | j 'len(d["results"])')
  [ "$a$b" = "01" ] && { moved=yes; break; }; sleep 0.1
done
check "moved place found at its new spot only" "$moved" yes

check "delete" "$(curl -s -o /dev/null -w '%{http_code}' -XDELETE $BASE/api/places/$ID)" 204
gone=no
for _ in $(seq 1 50); do
  [ "$(curl -s "$BASE/v1/nearby?lat=15.2&lng=107.7&radius=30" | j 'len(d["results"])')" = "0" ] && { gone=yes; break; }; sleep 0.1
done
check "deleted place gone from search" "$gone" yes
check "bad latitude rejected" "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/v1/nearby?lat=95&lng=1")" 400
check "density view" "$(curl -s "$BASE/v1/density?lat_lo=20.9&lat_hi=21.1&lng_lo=105.7&lng_hi=105.95&precision=5" | j 'sum(c["count"] for c in d["cells"]) > 10000')" True

echo "passed $ok, failed $bad"
[ "$bad" = 0 ]
