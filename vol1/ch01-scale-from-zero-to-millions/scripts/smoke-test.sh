#!/usr/bin/env bash
# End-to-end check of the chapter 1 stack. Needs curl and jq.
#   ./scripts/smoke-test.sh                       # docker compose defaults
#   LB_URL=http://localhost:8080 CDN_URL=http://localhost:3000 ./scripts/smoke-test.sh
set -euo pipefail

LB_URL="${LB_URL:-http://localhost:8080}"
CDN_URL="${CDN_URL:-http://localhost:3000}"
pass=0
ok()   { echo "  ✓ $*"; pass=$((pass + 1)); }
fail() { echo "  ✗ $*"; exit 1; }
header() { grep -i "^$1:" | head -1 | cut -d' ' -f2- | tr -d '\r'; }

echo "1. Load balancer and API replicas"
for i in $(seq 1 30); do
  curl -fs "$LB_URL/healthz" >/dev/null && break
  [ "$i" = 30 ] && fail "API not reachable at $LB_URL"
  sleep 2
done
replicas=$(for i in $(seq 1 12); do curl -fsI "$LB_URL/api/info" | header X-Served-By; done | sort -u)
count=$(echo "$replicas" | grep -c . || true)
[ "$count" -ge 2 ] || fail "only one replica answered: $replicas"
ok "12 requests were spread over $count replicas: $(echo $replicas | tr '\n' ' ')"

echo "2. Session works on every replica (stateless web tier)"
token=$(curl -fs -X POST "$LB_URL/api/sessions" -H 'Content-Type: application/json' -d '{"name":"smoke-test"}' | jq -r .token)
[ -n "$token" ] && [ "$token" != null ] || fail "no session token"
seen=$(for i in $(seq 1 6); do curl -fsi "$LB_URL/api/me" -H "Authorization: Bearer $token" | header X-Served-By; done | sort -u | grep -c .)
ok "token accepted by $seen different replicas"

echo "3. Write goes to the primary"
post=$(curl -fs -X POST "$LB_URL/api/posts" -H 'Content-Type: application/json' -H "Authorization: Bearer $token" \
  -d '{"content":"hello from the smoke test at '"$(date +%T)"'"}')
id=$(echo "$post" | jq -r .id)
[ "$(echo "$post" | jq -r .status)" = pending ] || fail "new post should be pending: $post"
ok "created post #$id (status pending)"

echo "4. Cache-aside: first read MISS, second read HIT"
sleep 1 # give the replica a moment to replay the insert
first=$(curl -fsi "$LB_URL/api/posts/$id")
second=$(curl -fsi "$LB_URL/api/posts/$id")
c1=$(echo "$first" | header X-Cache); s1=$(echo "$first" | header X-Data-Source)
c2=$(echo "$second" | header X-Cache)
[ "$c1" = MISS ] && [ "$c2" = HIT ] || fail "expected MISS then HIT, got $c1 then $c2"
ok "MISS (from $s1) then HIT"

echo "5. Reads go to the replica"
[ "$s1" = replica ] || fail "expected the replica to serve the read, got $s1"
ok "X-Data-Source: replica"

echo "6. Worker processes the queued job"
for i in $(seq 1 20); do
  status=$(curl -fs "$LB_URL/api/posts/$id" | jq -r .status)
  [ "$status" = processed ] && break
  sleep 1
done
[ "$status" = processed ] || fail "post #$id still $status after 20s"
ok "post #$id processed, word_count=$(curl -fs "$LB_URL/api/posts/$id" | jq -r .word_count)"

echo "7. CDN serves the UI with cache headers"
curl -fs "$CDN_URL/" | grep -q '<div id="root">' || fail "index.html not served"
asset=$(curl -fs "$CDN_URL/" | grep -o '/assets/[^"]*\.js' | head -1)
cc=$(curl -fsI "$CDN_URL$asset" | header Cache-Control)
echo "$cc" | grep -q immutable || fail "asset $asset has Cache-Control '$cc'"
ok "index.html served, $asset cached with '$cc'"
curl -fs "$CDN_URL/config.js" | grep -q apiBase || fail "config.js missing"
ok "runtime config.js present"

echo
echo "All $pass checks passed."
