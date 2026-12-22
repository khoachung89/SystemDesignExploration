#!/usr/bin/env bash
# Quick end-to-end check of Cổng Trả. Run after `docker compose up --build -d`.
#   BASE=http://localhost:3011 ./scripts/smoke-test.sh
# Note: it clears the lab data first.
set -u
BASE=${BASE:-http://localhost:3011}
J="content-type: application/json"
pass=0; fail=0
ok()  { echo "  ✓ $1"; pass=$((pass+1)); }
bad() { echo "  ✗ $1"; fail=$((fail+1)); }
py()  { python3 -c "import json,sys;d=json.load(sys.stdin);print($1)" 2>/dev/null; }
k="smoke-$(date +%s)"

echo "Cổng Trả smoke test against $BASE"
for i in $(seq 1 60); do curl -sf "$BASE/api/healthz" >/dev/null && break; sleep 2; done
curl -s -XPOST "$BASE/api/lab/reset" >/dev/null
curl -s -H "$J" -d '{}' "$BASE/api/lab/chaos" >/dev/null
[ "$(curl -s "$BASE/api/catalog" | py 'len(d)')" = "6" ] && ok "API is up, catalog has 6 products" || bad "catalog not served"

cart='{"buyer":"Smoke","cart":[{"product_id":"tra-sen","qty":2},{"product_id":"chen-men"}]}'
r1=$(curl -s -H "$J" -H "Idempotency-Key: $k-1" -d "$cart" "$BASE/api/checkouts")
r2=$(curl -s -H "$J" -H "Idempotency-Key: $k-1" -d "$cart" "$BASE/api/checkouts")
id=$(echo "$r1" | py 'd["id"]'); ss=$(echo "$r1" | py 'd["psp_session"]')
[ "$(echo "$r1" | py 'd["amount"]')" = "790000" ] && [ "$(echo "$r2" | py 'd["id"]')" = "$id" ] \
  && ok "checkout of 790.000 ₫; same key returns the same checkout" || bad "checkout or replay failed"
[ "$(curl -s -o /dev/null -w '%{http_code}' -H "$J" -H "Idempotency-Key: $k-1" -d '{"buyer":"X","cart":[{"product_id":"so-tay"}]}' "$BASE/api/checkouts")" = "409" ] \
  && ok "same key, different cart: 409" || bad "key reuse with another cart was accepted"

[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/psp/pay/$ss")" = "200" ] && ok "hosted payment page opens" || bad "payment page missing"
loc=$(curl -s -o /dev/null -w '%{redirect_url}' -d outcome=success "$BASE/psp/pay/$ss")
case "$loc" in */ket-qua/$id) ok "provider sends the buyer back to the result page";; *) bad "redirect went to: $loc";; esac

st=""; for i in $(seq 1 20); do st=$(curl -s "$BASE/api/checkouts/$id" | py 'd["status"]+"/"+str(len(d["ledger"]))'); [ "$st" = "succeeded/1" ] && break; sleep 0.5; done
[ "$st" = "succeeded/1" ] && ok "webhook marked it paid and the ledger posted it once" || bad "after webhook: $st"

[ "$(curl -s -o /dev/null -w '%{http_code}' -H "$J" -H 'Psp-Signature: t=1,v1=00' -d '{"event_id":"forged","type":"payment.succeeded","session_id":"x"}' "$BASE/api/psp/webhook")" = "400" ] \
  && ok "forged webhook: 400" || bad "unsigned webhook was accepted"

curl -s -H "$J" -H "Idempotency-Key: $k-r1" -d '{"amount":300000}' "$BASE/api/checkouts/$id/refunds" >/dev/null
st=""; for i in $(seq 1 20); do st=$(curl -s "$BASE/api/checkouts/$id" | py 'd["status"]+"/"+str(len(d["ledger"]))'); [ "$st" = "partially_refunded/2" ] && break; sleep 0.5; done
[ "$st" = "partially_refunded/2" ] && ok "partial refund of 300.000 ₫ posted" || bad "after refund: $st"

# Lose every webhook: the server must find out by asking the provider.
curl -s -H "$J" -d '{"webhook_drop_rate":1}' "$BASE/api/lab/chaos" >/dev/null
r=$(curl -s -H "$J" -H "Idempotency-Key: $k-2" -d '{"buyer":"Smoke","cart":[{"product_id":"so-tay"}]}' "$BASE/api/checkouts")
id2=$(echo "$r" | py 'd["id"]'); ss2=$(echo "$r" | py 'd["psp_session"]')
curl -s -o /dev/null -d outcome=success "$BASE/psp/pay/$ss2"
curl -s -H "$J" -d '{}' "$BASE/api/lab/chaos" >/dev/null
echo "    (waiting up to 60 s for the server to ask the provider)"
src=""; for i in $(seq 1 60); do src=$(curl -s "$BASE/api/checkouts/$id2" | py 'd["status"]+"/"+",".join(e["source"] for e in d["events"])'); [ "$src" = "succeeded/poll" ] && break; sleep 1; done
[ "$src" = "succeeded/poll" ] && ok "lost webhook recovered by asking the provider" || bad "lost webhook: $src"

c=$(curl -s "$BASE/api/lab/consistency")
[ "$(echo "$c" | py 'd["ok"]')" = "True" ] && ok "books balance: debits = credits, wallets match the ledger" || bad "consistency: $c"

r=$(curl -s -XPOST "$BASE/api/recon")
[ "$(echo "$r" | py 'len(d["issues"])')" = "0" ] && [ "$(echo "$r" | py 'd["payout"]')" != "None" ] \
  && ok "reconciliation matches the provider's file; payout recorded" || bad "reconciliation: $(echo "$r" | head -c 300)"

echo "$pass passed, $fail failed"
[ "$fail" = 0 ]
