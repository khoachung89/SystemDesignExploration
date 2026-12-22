#!/usr/bin/env bash
# Smoke test for chapter 7. Needs curl and python3.
#   docker compose up --build -d && ./scripts/smoke-test.sh
# Goes through the UI's nginx (BASE), which spreads /api over the replicas.
set -uo pipefail

BASE=${BASE:-http://localhost:3000}
REPLICAS=${REPLICAS:-3}
pass=0; fail=0
ok()  { echo "  ✅ $1"; pass=$((pass+1)); }
bad() { echo "  ❌ $1"; fail=$((fail+1)); }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }
skew() { curl -s -X POST -H 'content-type: application/json' -d "{\"node\":\"$1\",\"skew_ms\":$2}" "$BASE/api/clock" >/dev/null; }
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

echo "1. UI is served"
code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = 200 ] && ok "UI trả về 200" || bad "UI trả về $code"

echo "2. Every replica holds its own worker ID"
sleep 3
read -r n distinct <<<"$(curl -s "$BASE/api/workers" | json "len(d['leases']), len({l['worker_id'] for l in d['leases']})")"
[ "$n" -ge "$REPLICAS" ] && [ "$n" = "$distinct" ] && ok "$n bản, $distinct worker ID khác nhau" || bad "$n hợp đồng thuê, $distinct worker ID khác nhau"
for l in $(curl -s "$BASE/api/workers" | json "' '.join(l['holder'] for l in d['leases'])"); do skew "$l" 0; done

echo "3. All six strategies answer"
good=""
for s in snowflake uuid4 uuid7 ticket ticket_pair segment; do
  c=$(curl -s "$BASE/api/next?strategy=$s&count=5" | json "len(d.get('ids',[]))" 2>/dev/null)
  [ "$c" = 5 ] && good="$good $s"
done
[ "$(echo $good | wc -w)" = 6 ] && ok "đủ 6 cách:$good" || bad "chỉ có:$good"

# Fire 30 batches of 1000 in parallel through the load balancer and check for duplicates.
blast() {
  rm -f "$TMP"/b-*
  for k in $(seq 1 30); do curl -s "$BASE/api/next?strategy=$1&count=1000" > "$TMP/b-$k" & done; wait
  python3 - "$TMP" <<'PY'
import json,sys,glob
ids=[]; nodes=set(); err=0; inc=True
for f in glob.glob(sys.argv[1]+"/b-*"):
    try: d=json.load(open(f))
    except Exception: err+=1; continue
    if "ids" not in d: err+=1; continue
    ids+=d["ids"]; nodes.add(d["node"])
    try: v=[int(x) for x in d["ids"]]; inc = inc and all(a<b for a,b in zip(v,v[1:]))
    except ValueError: pass
print(len(ids), len(set(ids)), len(nodes), err, inc)
PY
}

i=4
for s in snowflake segment ticket_pair uuid7; do
  echo "$i. $s: 30,000 IDs from all replicas at once, no duplicates"
  read -r total uniq nodes errs inc <<<"$(blast $s)"
  [ "$total" = 30000 ] && [ "$uniq" = 30000 ] && [ "$errs" = 0 ] && ok "$uniq/$total khác nhau, từ $nodes bản, tăng dần trong lô: $inc" || bad "$s: $uniq/$total khác nhau, $errs lô lỗi"
  i=$((i+1))
done

echo "8. Snowflake IDs decode to now, this datacenter and a leased worker"
id=$(curl -s "$BASE/api/next" | json "d['ids'][0]")
read -r age dc worker <<<"$(curl -s "$BASE/api/decode/$id" | json "abs(__import__('time').time()*1000 - d['parts']['time_utc_ms']) < 5000, d['parts']['datacenter'], d['parts']['worker']")"
leased=$(curl -s "$BASE/api/workers" | json "$worker in [l['worker_id'] for l in d['leases']]")
[ "$age" = True ] && [ "$dc" = 1 ] && [ "$leased" = True ] && ok "ID $id: giờ hiện tại, datacenter $dc, worker $worker" || bad "giải mã: gần giờ=$age dc=$dc worker=$worker thuê=$leased"

echo "9. A replica whose clock jumps back 60 s refuses Snowflake IDs; the others keep going"
victim=$(curl -s "$BASE/api/workers" | json "d['leases'][0]['holder']")
skew "$victim" -60000; sleep 3
refused=0; served=0
for k in $(seq 1 30); do
  r=$(curl -s "$BASE/api/next")
  echo "$r" | grep -q "clock moved backwards" && refused=$((refused+1))
  echo "$r" | grep -q '"ids"' && served=$((served+1))
done
skew "$victim" 0
[ "$served" = 30 ] && ok "$victim bị lệch giờ, 30/30 yêu cầu vẫn được bản khác phục vụ (nginx thử bản kế tiếp khi gặp 503)" || bad "phục vụ $served/30, từ chối $refused"

echo
echo "Kết quả: $pass đạt, $fail lỗi"
[ "$fail" = 0 ]
