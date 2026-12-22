#!/usr/bin/env bash
# Quick end-to-end check of Đỉnh Bảng. Run after `docker compose up --build -d`.
#   BASE=http://localhost:3010 ./scripts/smoke-test.sh
set -u
BASE=${BASE:-http://localhost:3010}
J="content-type: application/json"
pass=0; fail=0
ok()  { echo "  ✓ $1"; pass=$((pass+1)); }
bad() { echo "  ✗ $1"; fail=$((fail+1)); }
py()  { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)" 2>/dev/null; }
tag="smoke$(date +%s)"

echo "Đỉnh Bảng smoke test against $BASE"
for i in $(seq 1 60); do curl -sf "$BASE/api/healthz" >/dev/null && break; sleep 2; done
[ "$(curl -s "$BASE/api/healthz" | py 'd["redis"]')" = "PONG" ] && ok "API is up and reaches Redis" || bad "API is not healthy"

a=$(curl -s -H "$J" -d "{\"name\":\"$tag-a\"}" "$BASE/api/players" | py 'd["id"]')
b=$(curl -s -H "$J" -d "{\"name\":\"$tag-b\"}" "$BASE/api/players" | py 'd["id"]')
again=$(curl -s -H "$J" -d "{\"name\":\"$tag-a\"}" "$BASE/api/players" | py 'd["id"]')
[ -n "$a" ] && [ -n "$b" ] && [ "$a" = "$again" ] && ok "players created; same name gives the same id" || bad "player create/upsert failed"

# Open the live stream before anyone scores.
curl -sN -m 6 "$BASE/api/events" > /tmp/$tag.sse &
sse=$!; sleep 1

win() { curl -s -H "$J" -d "{\"player_id\":$1,\"points\":$2,\"match_id\":\"$3\"}" "$BASE/api/matches"; }
r1=$(win "$a" 900 "$tag-1" | py 'd["points"]')
r2=$(win "$a" 900 "$tag-2" | py 'd["points"]')
[ "$r2" = "1800" ] && ok "two wins add up to 1800 points" || bad "points after two wins: ${r2:-none}"

dup=$(win "$a" 900 "$tag-2" | py 'd["duplicate"]')
pts=$(curl -s "$BASE/api/players/$a/rank" | py 'd["points"]')
[ "$dup" = "True" ] && [ "$pts" = "1800" ] && ok "a retried match is not counted twice" || bad "retry changed points (dup=$dup pts=$pts)"

[ "$(curl -s -o /dev/null -w '%{http_code}' -H "$J" -d "{\"player_id\":$a,\"points\":5000}" "$BASE/api/matches")" = "400" ] \
  && ok "points over the limit: 400" || bad "oversized win was accepted"
[ "$(curl -s -o /dev/null -w '%{http_code}' -H "$J" -d '{"player_id":999999999,"points":5}' "$BASE/api/matches")" = "400" ] \
  && ok "unknown player: 400" || bad "win for unknown player was accepted"

# Same total for b, but scored later: a must stay ahead.
win "$b" 900 "$tag-3" >/dev/null; win "$b" 900 "$tag-4" >/dev/null
ra=$(curl -s "$BASE/api/players/$a/rank" | py 'd["rank"]')
rb=$(curl -s "$BASE/api/players/$b/rank" | py 'd["rank"]')
[ -n "$ra" ] && [ -n "$rb" ] && [ "$ra" -lt "$rb" ] && ok "tie on points: whoever got there first ranks higher ($ra < $rb)" || bad "tie order wrong (a=$ra b=$rb)"

s1=$(curl -s "$BASE/api/top?n=10" | py '[r["player_id"] for r in d["rows"]]')
s2=$(curl -s "$BASE/api/top?n=10&mode=sharded" | py '[r["player_id"] for r in d["rows"]]')
[ -n "$s1" ] && [ "$s1" = "$s2" ] && ok "single set and 4 shards give the same top 10" || bad "top 10 differs between layouts"

nb=$(curl -s "$BASE/api/players/$a/rank?around=2" | py "any(r['player_id']==$a for r in d['neighbors'])")
[ "$nb" = "True" ] && ok "rank view includes the player among neighbours" || bad "neighbours missing the player"

wait $sse 2>/dev/null
grep -q "event: top" /tmp/$tag.sse && ok "live stream pushed a new top 10" || bad "no live update arrived"
rm -f /tmp/$tag.sse

echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
