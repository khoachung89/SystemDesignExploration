#!/usr/bin/env bash
# Quick end-to-end check of Phiên Chợ. Run after `docker compose up --build -d`.
#   BASE=http://localhost:3013 ./scripts/smoke-test.sh
# Note: it clears the lab data first, and crashes the primary engine once
# (Docker restarts it; the test waits for the cluster to settle).
set -u
BASE=${BASE:-http://localhost:3013}
J="content-type: application/json"
pass=0; fail=0
ok()  { echo "  ✓ $1"; pass=$((pass+1)); }
bad() { echo "  ✗ $1"; fail=$((fail+1)); }
py()  { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)" 2>/dev/null; }
order() { curl -s -H "$J" -d "$1" "$BASE/api/orders"; }
cluster() { curl -s "$BASE/api/cluster"; }

echo "Phiên Chợ smoke test against $BASE"
for i in $(seq 1 60); do curl -sf "$BASE/api/healthz" >/dev/null && [ -n "$(cluster | py 'd["leader"]')" ] && break; sleep 2; done
curl -s -XPOST "$BASE/api/lab/bots" -H "$J" -d '{"rate":0}' >/dev/null
r=$(curl -s -XPOST "$BASE/api/lab/reset" | py 'd["funded"]')
[ "$r" = "28" ] && ok "reset and funded 28 lab accounts" || bad "reset: '$r'"
roles=$(cluster | py '",".join(sorted((n.get("stats") or {}).get("role","down") for n in d["nodes"]))')
[ "$roles" = "primary,standby" ] && ok "one primary and one standby" || bad "roles: $roles"

# Price-time priority: two sellers at the same price, the older one fills first.
order '{"account":"nd01","symbol":"MAY","side":"sell","price":25500,"qty":10}' >/dev/null
order '{"account":"nd02","symbol":"MAY","side":"sell","price":25500,"qty":10}' >/dev/null
t=$(order '{"account":"nd03","symbol":"MAY","side":"buy","price":25500,"qty":15}' | py '",".join("%s:%s" % (e["seller"], e["qty"]) for e in d["events"] if e["type"]=="trade")')
[ "$t" = "nd01:10,nd02:5" ] && ok "price-time priority: older seller nd01 filled first ($t)" || bad "matching: '$t'"

# Same client id twice -> one order.
a=$(order '{"account":"nd04","client_id":"smoke-1","symbol":"GIO","side":"buy","price":11900,"qty":3}' | py 'd["order_id"]')
b=$(order '{"account":"nd04","client_id":"smoke-1","symbol":"GIO","side":"buy","price":11900,"qty":3}' | py 'd["status"]+" "+str(d["order_id"])')
[ "$b" = "duplicate $a" ] && ok "resending client id smoke-1 returns order #$a, no second order" || bad "duplicate: '$a' / '$b'"

# Risk checks at the gateway.
s=$(order '{"account":"nd05","symbol":"GOM","side":"buy","price":60000,"qty":1}' | py 'd["status"]')
s2=$(order '{"account":"nd05","symbol":"GOM","side":"buy","price":48050,"qty":1}' | py 'd["status"]')
[ "$s" = "rejected" ] && [ "$s2" = "rejected" ] && ok "gateway rejects a price outside the ±7% band and an off-tick price" || bad "risk: $s $s2"

# Cancel returns the reserved cash.
id=$(order '{"account":"nd06","symbol":"MAY","side":"buy","price":24000,"qty":100}' | py 'd["order_id"]')
held=$(curl -s "$BASE/api/accounts/nd06" | py 'd["account"]["cash_held"]')
c=$(curl -s -XDELETE "$BASE/api/orders/$id?account=nd06" | py 'd["status"]')
held2=$(curl -s "$BASE/api/accounts/nd06" | py 'd["account"]["cash_held"]')
[ "$held" = "2400000" ] && [ "$c" = "canceled" ] && [ "$held2" = "0" ] && ok "buy order held 2,400,000 đồng; cancel released it" || bad "cancel: $held $c $held2"

# A burst through the whole path.
bu=$(curl -s -XPOST "$BASE/api/lab/burst" -H "$J" -d '{"n":2000,"concurrency":16}')
n=$(echo "$bu" | py 'sum(v for k,v in d["statuses"].items() if k not in ("error",))')
echo "    $(echo "$bu" | py '"%.0f/s, p50 %.1f ms, p99 %.1f ms, %.1f orders per fsync" % (d["per_second"], d["p50_ms"], d["p99_ms"], d["group_commit"]["avg_batch"])')"
[ "$n" = "2000" ] && ok "burst of 2000 orders all answered" || bad "burst answered $n"

ck() { curl -s "$BASE/api/lab/check" | py '"ok" if d["ok"] else "; ".join(c["name"]+": "+c["detail"] for c in d["checks"] if not c["ok"])'; }
v=$(ck)
[ "$v" = "ok" ] && ok "books balance, standby digest equals primary, reporter has every trade" || bad "check: $v"

# Market data stream.
md=$(timeout 3 curl -sN "$BASE/api/stream" | grep -m1 '^data:' | cut -c7- | py 'len(d["books"])')
[ "$md" = "3" ] && ok "market data stream sends depth for 3 symbols" || bad "stream: '$md'"

# History from PostgreSQL.
h=$(curl -s "$BASE/api/history/candles?symbol=MAY" | py 'sum(c["trades"] for c in d)')
[ -n "$h" ] && [ "$h" -gt 0 ] && ok "reporter built 1-minute candles from $h MAY trades" || bad "candles: '$h'"

# Failover: crash the primary while orders are flowing.
old=$(cluster | py '[n["stats"]["name"] for n in d["nodes"] if n.get("stats") and n["stats"]["role"]=="primary"][0]')
curl -s -XPOST "$BASE/api/lab/burst" -H "$J" -d '{"n":3000,"concurrency":8}' > /tmp/phiencho-smoke-burst.json &
sleep 0.3
curl -s -XPOST "$BASE/api/cluster/crash?node=$old&down_ms=5000" >/dev/null
wait
new=""
for i in $(seq 1 30); do
  new=$(cluster | py '[n["stats"]["name"] for n in d["nodes"] if n.get("stats") and n["stats"]["role"]=="primary"][0]')
  [ -n "$new" ] && [ "$new" != "$old" ] && break; sleep 1
done
errs=$(py 'd["statuses"].get("error",0)' < /tmp/phiencho-smoke-burst.json)
[ -n "$new" ] && [ "$new" != "$old" ] && [ "$errs" = "0" ] && ok "crashed $old mid-burst: $new took over, all 3000 orders answered ($(py 'd["retried"]' < /tmp/phiencho-smoke-burst.json) retried)" || bad "failover: old=$old new=$new errors=$errs"
for i in $(seq 1 40); do
  roles=$(cluster | py '",".join(sorted((n.get("stats") or {}).get("role","down") for n in d["nodes"]))')
  [ "$roles" = "primary,standby" ] && break; sleep 1
done
v=$(ck)
[ "$roles" = "primary,standby" ] && [ "$v" = "ok" ] && ok "$old came back as standby, copied the journal again, all checks pass" || bad "after failover: roles=$roles check=$v"

curl -s -XPOST "$BASE/api/lab/bots" -H "$J" -d '{"rate":15}' >/dev/null
echo "passed $pass, failed $fail"
[ $fail -eq 0 ]
