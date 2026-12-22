#!/usr/bin/env bash
# Quick end-to-end check of Túi Gọn. Run after `docker compose up --build -d`.
#   BASE=http://localhost:3012 ./scripts/smoke-test.sh
# Note: it clears the lab data first.
set -u
BASE=${BASE:-http://localhost:3012}
J="content-type: application/json"
pass=0; fail=0
ok()  { echo "  ✓ $1"; pass=$((pass+1)); }
bad() { echo "  ✗ $1"; fail=$((fail+1)); }
py()  { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)" 2>/dev/null; }
k="smoke-$(date +%s)"
bal() { curl -s "$BASE/api/accounts/$1" | py 'd["live"]["balance"]'; }
state() { curl -s "$BASE/api/transfers/$1" | py 'd["state"]'; }

echo "Túi Gọn smoke test against $BASE"
for i in $(seq 1 60); do curl -sf "$BASE/api/healthz" >/dev/null && break; sleep 2; done
curl -s -XPOST "$BASE/api/lab/reset" >/dev/null
[ "$(curl -s "$BASE/api/shards" | py 'sum(1 for s in d["shards"] if "seq" in s)')" = "3" ] && ok "gateway is up and reaches all 3 shards" || bad "not all shards reachable"

# Open two wallets on different shards, so a transfer between them needs the saga.
a=$(curl -s -H "$J" -H "Idempotency-Key: $k-a" -d '{"owner":"Kiểm Thử A"}' "$BASE/api/accounts" | py 'd["account"]+" "+str(d["shard"])')
a2=$(curl -s -H "$J" -H "Idempotency-Key: $k-a" -d '{"owner":"Kiểm Thử A"}' "$BASE/api/accounts" | py 'd["account"]+" "+str(d["shard"])')
A=${a% *}; SA=${a#* }
[ -n "$A" ] && [ "$a" = "$a2" ] && ok "opened $A on shard $SA; same key returns the same wallet" || bad "open: '$a' vs '$a2'"
B=""; i=0
while [ -z "$B" ] && [ $i -lt 20 ]; do
  b=$(curl -s -H "$J" -H "Idempotency-Key: $k-b$i" -d '{"owner":"Kiểm Thử B"}' "$BASE/api/accounts" | py 'd["account"]+" "+str(d["shard"])')
  [ "${b#* }" != "$SA" ] && B=${b% *}; i=$((i+1))
done
[ -n "$B" ] && ok "opened $B on another shard" || bad "could not get a wallet on another shard"

curl -s -H "$J" -H "Idempotency-Key: $k-dep" -d '{"amount":500000}' "$BASE/api/accounts/$A/deposit" >/dev/null
curl -s -H "$J" -H "Idempotency-Key: $k-dep" -d '{"amount":500000}' "$BASE/api/accounts/$A/deposit" >/dev/null
[ "$(bal $A)" = "500000" ] && ok "deposit sent twice with one key counts once (500.000 ₫)" || bad "balance after double deposit: $(bal $A)"

t=$(curl -s -H "$J" -H "Idempotency-Key: $k-t1" -d "{\"from\":\"$A\",\"to\":\"$B\",\"amount\":120000}" "$BASE/api/transfers")
id=$(echo "$t" | py 'd["id"]')
code=$(curl -s -o /dev/null -w '%{http_code}' -H "$J" -H "Idempotency-Key: $k-t1" -d "{\"from\":\"$A\",\"to\":\"$B\",\"amount\":120000}" "$BASE/api/transfers")
[ "$(echo "$t" | py 'd["kind"]+"/"+d["state"]')" = "cross/done" ] && [ "$code" = "200" ] && [ "$(bal $A)/$(bal $B)" = "380000/120000" ] \
  && ok "cross-shard transfer done; resend returns it (200) and moves no more money" || bad "transfer: $(echo "$t" | py 'd["state"]'), resend $code, $(bal $A)/$(bal $B)"
[ "$(curl -s -o /dev/null -w '%{http_code}' -H "$J" -H "Idempotency-Key: $k-t1" -d "{\"from\":\"$A\",\"to\":\"$B\",\"amount\":1}" "$BASE/api/transfers")" = "409" ] \
  && ok "same key, different transfer: 409" || bad "key reuse with another body was accepted"

t=$(curl -s -H "$J" -H "Idempotency-Key: $k-t2" -d "{\"from\":\"$A\",\"to\":\"$B\",\"amount\":9000000}" "$BASE/api/transfers")
[ "$(echo "$t" | py 'd["state"]')" = "failed" ] && [ "$(bal $A)" = "380000" ] && ok "overdraft is refused, nothing moves" || bad "overdraft: $(echo "$t" | py 'd["state"]')"

curl -s -H "$J" -d '{"frozen":true}' "$BASE/api/accounts/$B/freeze" >/dev/null
t=$(curl -s -H "$J" -H "Idempotency-Key: $k-t3" -d "{\"from\":\"$A\",\"to\":\"$B\",\"amount\":50000}" "$BASE/api/transfers")
steps=$(echo "$t" | py '",".join(s["step"]+":"+s["outcome"] for s in d["steps"])')
[ "$(echo "$t" | py 'd["state"]')" = "refunded" ] && [ "$(bal $A)" = "380000" ] \
  && ok "frozen receiver: debit, credit refused, refund ($steps)" || bad "frozen receiver: $(echo "$t" | py 'd["state"]') $steps"
curl -s -H "$J" -d '{"frozen":false}' "$BASE/api/accounts/$B/freeze" >/dev/null

v=""; for i in $(seq 1 20); do v=$(curl -s "$BASE/api/accounts" | py "[x['balance'] for x in d['accounts'] if x['account']=='$A'][0]"); [ "$v" = "380000" ] && break; sleep 0.3; done
[ "$v" = "380000" ] && ok "read model caught up with the event log" || bad "read model shows $v"

seq1=$(curl -s "$BASE/api/events?shard=$SA&account=$A" | py 'sorted(e["seq"] for e in d if e["kind"]=="deposited")[0]')
[ "$(curl -s "$BASE/api/accounts/$A?at=$seq1" | py 'd["live"]["balance"]')" = "500000" ] \
  && ok "time travel: balance right after the deposit was 500.000 ₫" || bad "replay to #$seq1 failed"

curl -s -XPOST -H "$J" -d '{"accounts":12,"deposit":1000000}' "$BASE/api/lab/seed" >/dev/null
for i in 1 2 3 4; do curl -s -H "$J" -d '{"crash_after_step":0.3,"shard_fail_rate":0.3}' "$BASE/api/lab/chaos" >/dev/null; done
burst=$(curl -s -H "$J" -d '{"n":300,"concurrency":12,"double":true,"freeze":1}' "$BASE/api/lab/burst")
for i in 1 2 3 4; do curl -s -H "$J" -d '{"crash_after_step":0,"shard_fail_rate":0}' "$BASE/api/lab/chaos" >/dev/null; done
open=1; for i in $(seq 1 40); do open=$(curl -s "$BASE/api/transfers?state=open" | py 'len(d["transfers"])'); [ "$open" = "0" ] && break; sleep 1; done
chk=$(curl -s "$BASE/api/lab/check")
[ "$open" = "0" ] && [ "$(echo "$burst" | py 'd["n"]-d["errors"]')" = "300" ] && [ "$(echo "$chk" | py 'd["ok"]')" = "True" ] \
  && ok "300 transfers with gateway crashes and shard errors all settled; every invariant holds ($(echo "$chk" | py '", ".join(f"{k} {v}" for k,v in sorted(d["by_state"].items()))'))" \
  || bad "after chaos: burst $(echo "$burst" | head -c 200), $open still open; $(echo "$chk" | py '[c["name"] for c in d["checks"] if not c["ok"]]')"

snap=$(curl -s -XPOST "$BASE/api/lab/snapshot" | py 'len(d)')
ver=$(curl -s -XPOST "$BASE/api/lab/verify" | py 'all(v["ok"] for v in d)')
[ "$snap" = "3" ] && [ "$ver" = "True" ] && ok "snapshot taken; rebuilding every shard from its log gives the live state" || bad "snapshot $snap, verify $ver"

echo; echo "$pass passed, $fail failed"
[ $fail -eq 0 ]
