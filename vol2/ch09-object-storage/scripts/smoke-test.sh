#!/usr/bin/env bash
# Quick end-to-end check of Hầm Chứa. Run after `docker compose up --build -d`.
#   BASE=http://localhost:3009 ./scripts/smoke-test.sh
set -u
BASE=${BASE:-http://localhost:3009}
K="x-access-key: ${ACCESS_KEY:-hamchua-demo}"
J="content-type: application/json"
pass=0; fail=0
ok()  { echo "  ✓ $1"; pass=$((pass+1)); }
bad() { echo "  ✗ $1"; fail=$((fail+1)); }
tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT
B="smoke-$(date +%s)"; E="$B-ec"

echo "Hầm Chứa smoke test against $BASE"
for i in $(seq 1 60); do curl -sf "$BASE/api/healthz" >/dev/null && break; sleep 2; done
up=$(curl -s "$BASE/api/healthz" | python3 -c "import json,sys;print(json.load(sys.stdin)['nodes_up'])" 2>/dev/null)
[ "$up" = "6" ] && ok "API is up and sees 6 data nodes" || bad "API sees ${up:-no} data nodes"

[ "$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/buckets")" = "401" ] && ok "no key: 401" || bad "request without key was not refused"

curl -s -H "$K" -H "$J" -d "{\"name\":\"$B\",\"versioning\":true}" "$BASE/api/buckets" >/dev/null
curl -s -H "$K" -H "$J" -d "{\"name\":\"$E\",\"durability\":\"ec4+2\"}" "$BASE/api/buckets" >/dev/null
head -c 9000000 /dev/urandom > "$tmp/f.bin"; want=$(sha256sum < "$tmp/f.bin" | cut -d' ' -f1)
for b in "$B" "$E"; do
  curl -s -H "$K" -T "$tmp/f.bin" "$BASE/api/buckets/$b/objects/a/f.bin" >/dev/null
  got=$(curl -s -H "$K" "$BASE/api/buckets/$b/objects/a/f.bin" | sha256sum | cut -d' ' -f1)
  [ "$got" = "$want" ] && ok "$b: 9 MB object round-trips byte for byte" || bad "$b: object came back different"
done

r=$(curl -s -H "$K" -r 100-199 "$BASE/api/buckets/$E/objects/a/f.bin" | wc -c)
[ "$r" = "100" ] && ok "range read returns exactly 100 bytes" || bad "range read returned $r bytes"

# Two data nodes down: erasure coding 4+2 still reads.
curl -s -H "$K" -H "$J" -d '{"on":true}' "$BASE/api/lab/nodes/dn1/fail" >/dev/null
curl -s -H "$K" -H "$J" -d '{"on":true}' "$BASE/api/lab/nodes/dn2/fail" >/dev/null
got=$(curl -s -H "$K" "$BASE/api/buckets/$E/objects/a/f.bin" | sha256sum | cut -d' ' -f1)
[ "$got" = "$want" ] && ok "with 2 nodes down, the 4+2 object still reads" || bad "4+2 read failed with 2 nodes down"
curl -s -H "$K" -H "$J" -d '{"on":false}' "$BASE/api/lab/nodes/dn1/fail" >/dev/null
curl -s -H "$K" -H "$J" -d '{"on":false}' "$BASE/api/lab/nodes/dn2/fail" >/dev/null

# Corrupt a copy; the read still gives the right bytes and reports the bad copy.
curl -s -H "$K" -H "$J" -d "{\"bucket\":\"$B\",\"key\":\"a/f.bin\"}" "$BASE/api/lab/corrupt" >/dev/null
rep=$(curl -s -H "$K" "$BASE/api/lab/read?bucket=$B&key=a/f.bin")
echo "$rep" | python3 -c "import json,sys;d=json.load(sys.stdin);sys.exit(0 if d['etag_ok'] and any(f['corrupt'] for f in d['failed']) else 1)" \
  && ok "corrupt copy detected, read served from a good copy" || bad "corruption not handled: $rep"
fixed=$(curl -s -H "$K" -H "$J" -d '{"deep":true}' "$BASE/api/lab/scrub")
rep=$(curl -s -H "$K" "$BASE/api/lab/read?bucket=$B&key=a/f.bin")
echo "$rep" | python3 -c "import json,sys;sys.exit(0 if not json.load(sys.stdin)['failed'] else 1)" \
  && ok "scrub repaired the corrupt copy" || bad "still a bad copy after scrub: $fixed"

# Versions and delete markers.
echo one | curl -s -H "$K" -T - "$BASE/api/buckets/$B/objects/v.txt" >/dev/null
echo two | curl -s -H "$K" -T - "$BASE/api/buckets/$B/objects/v.txt" >/dev/null
curl -s -H "$K" -X DELETE "$BASE/api/buckets/$B/objects/v.txt" >/dev/null
n=$(curl -s -H "$K" "$BASE/api/buckets/$B/versions/v.txt" | python3 -c "import json,sys;print(len(json.load(sys.stdin)))")
c=$(curl -s -o /dev/null -w '%{http_code}' -H "$K" "$BASE/api/buckets/$B/objects/v.txt")
[ "$n" = "3" ] && [ "$c" = "404" ] && ok "versioning: 2 versions + delete marker, latest reads 404" || bad "versions=$n, get=$c"

# Multipart upload of 3 parts.
split -b 3000000 -d "$tmp/f.bin" "$tmp/p."
U=$(curl -s -H "$K" -X POST "$BASE/api/buckets/$E/uploads/mp.bin" | python3 -c "import json,sys;print(json.load(sys.stdin)['upload_id'])")
i=1; for p in "$tmp"/p.*; do curl -s -H "$K" -T "$p" "$BASE/api/uploads/$U/parts/$i" >/dev/null; i=$((i+1)); done
curl -s -H "$K" -H "$J" -d '{"parts":[1,2,3]}' "$BASE/api/uploads/$U/complete" >/dev/null
got=$(curl -s -H "$K" "$BASE/api/buckets/$E/objects/mp.bin" | sha256sum | cut -d' ' -f1)
[ "$got" = "$want" ] && ok "multipart upload of 3 parts reassembles correctly" || bad "multipart object differs"

# Folder-style listing.
d=$(curl -s -H "$K" "$BASE/api/buckets/$E/objects?delimiter=/" | python3 -c "import json,sys;d=json.load(sys.stdin);print(','.join(d['common_prefixes'])+'|'+','.join(o['key'] for o in d['objects']))")
[ "$d" = "a/|mp.bin" ] && ok "listing with / shows folder a/ and mp.bin" || bad "listing was $d"

# Presigned link: works without the key, refuses a changed key.
P=$(curl -s -H "$K" -H "$J" -d '{"expires_in":60}' "$BASE/api/buckets/$E/presign/mp.bin" | python3 -c "import json,sys;print(json.load(sys.stdin)['url'])")
a=$(curl -s -o /dev/null -w '%{http_code}' "$BASE$P"); t=$(curl -s -o /dev/null -w '%{http_code}' "$BASE${P/mp.bin/a\/f.bin}")
[ "$a" = "200" ] && [ "$t" = "403" ] && ok "presigned link 200, tampered link 403" || bad "presigned $a, tampered $t"

echo "passed $pass, failed $fail"
[ "$fail" = 0 ]
