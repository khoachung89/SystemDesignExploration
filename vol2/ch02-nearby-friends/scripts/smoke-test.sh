#!/usr/bin/env bash
# Smoke test through the web entry point. Usage: BASE=http://localhost:3000 ./scripts/smoke-test.sh
set -u
BASE=${BASE:-http://localhost:3000}
cd "$(dirname "$0")"
ok=0; bad=0
check() { if [ "$2" = "$3" ]; then echo "ok   $1"; ok=$((ok+1)); else echo "BAD  $1 (got '$2', want '$3')"; bad=$((bad+1)); fi; }
j() { python3 -c "import sys,json; d=json.load(sys.stdin); print(eval(sys.argv[1], {}, {'d': d}))" "$1"; }

check "web page" "$(curl -s -o /dev/null -w '%{http_code}' $BASE/)" 200
check "20 demo users" "$(curl -s $BASE/api/demo-users | j 'len(d)')" 20
T=$(curl -s -XPOST $BASE/api/login -H 'content-type: application/json' -d '{"user_id":1}' | j 'd["token"]')
check "friends of user 1 (60+)" "$(curl -s $BASE/api/me/friends -H "authorization: Bearer $T" | j 'len(d) >= 60')" True
check "no token is 401" "$(curl -s -o /dev/null -w '%{http_code}' $BASE/api/me/friends)" 401
# /internal/ falls through to the React app, never to the API.
check "internal API not exposed" "$(curl -s $BASE/internal/friends/1 | grep -c '"friends"')" 0
echo "---- WebSocket ----"
if node ws-check.mjs "$BASE"; then ok=$((ok+1)); else bad=$((bad+1)); fi
# The simulator (if running) keeps writing history; give the worker a moment.
sleep 3
check "history written for user 7" "$(curl -s "$BASE/api/me/history?minutes=10" -H "authorization: Bearer $(curl -s -XPOST $BASE/api/login -H 'content-type: application/json' -d '{"user_id":7}' | j 'd["token"]')" | j 'len(d) >= 2')" True

echo "passed $ok, failed $bad"
[ "$bad" = 0 ]
