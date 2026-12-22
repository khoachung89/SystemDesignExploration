#!/usr/bin/env bash
# Smoke test for Rương. Run after `docker compose up --build -d`.
#   BASE=http://localhost:3000 ./scripts/smoke-test.sh
set -uo pipefail
BASE=${BASE:-http://localhost:3000}
ok=0; bad=0
pass() { echo "  ✓ $1"; ok=$((ok+1)); }
fail() { echo "  ✗ $1"; bad=$((bad+1)); }
need() { command -v "$1" >/dev/null || { echo "cần $1"; exit 2; }; }
need curl; need jq; need sha256sum
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT

echo "Rương smoke test → $BASE"
for i in $(seq 1 60); do curl -fs "$BASE/api/login" -H 'content-type: application/json' -d '{"name":"smoke"}' >/dev/null && break; sleep 2; done
TOKEN=$(curl -fs "$BASE/api/login" -H 'content-type: application/json' -d '{"name":"smoke"}' | jq -r .token)
[ -n "$TOKEN" ] && [ "$TOKEN" != null ] && pass "đăng nhập" || { fail "đăng nhập"; exit 1; }
H=(-H "authorization: Bearer $TOKEN" -H 'content-type: application/json')

# Uploads a file the way a client does: split into fixed 64 KB pieces here for
# simplicity (the server accepts any chunking), check, PUT missing, commit.
upload() { # path file base → commit json
  local path=$1 file=$2 base=$3 dir="$TMP/parts.$RANDOM"
  mkdir -p "$dir"; split -b 65536 -d -a 4 "$file" "$dir/p"
  local blocks="[]" hashes="[]"
  for p in "$dir"/p*; do
    local h; h=$(sha256sum "$p" | cut -d' ' -f1); local s; s=$(stat -c %s "$p")
    blocks=$(jq -c --arg h "$h" --argjson s "$s" '. + [{hash:$h,size:$s}]' <<<"$blocks")
    hashes=$(jq -c --arg h "$h" '. + [$h]' <<<"$hashes")
    cp "$p" "$TMP/blk.$h"
  done
  local miss; miss=$(curl -fs "${H[@]}" "$BASE/api/blocks/check" -d "{\"hashes\":$hashes}")
  echo "$miss" > "$TMP/last-check.json"
  for row in $(jq -r '.missing[] | "\(.hash)|\(.upload_url)"' <<<"$miss"); do
    curl -fs -X PUT --data-binary "@$TMP/blk.${row%%|*}" "$BASE${row#*|}" >/dev/null || echo "PUT failed" >&2
  done
  curl -s "${H[@]}" "$BASE/api/files/commit" -d "{\"path\":\"$path\",\"base_version\":$base,\"device\":\"smoke\",\"blocks\":$blocks}"
}

head -c 300000 /dev/urandom > "$TMP/a.bin"
NAME="/smoke/$(date +%s)-a.bin"
R=$(upload "$NAME" "$TMP/a.bin" 0); ID=$(jq -r .id <<<"$R")
[ "$(jq -r .status <<<"$R")" = saved ] && [ "$(jq -r .version <<<"$R")" = 1 ] && pass "tải lên file mới → v1" || fail "tải lên: $R"

curl -fs "${H[@]}" "$BASE/api/files/$ID/download" -o "$TMP/a.out"
cmp -s "$TMP/a.bin" "$TMP/a.out" && pass "tải về đúng từng byte" || fail "tải về khác file gốc"

# Same content again under another name: every block is already there.
R=$(upload "$NAME.copy" "$TMP/a.bin" 0)
[ "$(jq '.missing | length' "$TMP/last-check.json")" = 0 ] && pass "bỏ trùng: bản sao không phải gửi block nào" || fail "bản sao vẫn phải gửi block"

# Change the last 10 bytes: only the last block is new.
cp "$TMP/a.bin" "$TMP/b.bin"; printf 'XXXXXXXXXX' | dd of="$TMP/b.bin" bs=1 seek=299990 conv=notrunc status=none
R=$(upload "$NAME" "$TMP/b.bin" 1)
[ "$(jq -r .version <<<"$R")" = 2 ] && [ "$(jq '.missing | length' "$TMP/last-check.json")" = 1 ] && pass "sửa cuối file: gửi 1 block, lên v2" || fail "sửa file: $R"

# A second device still thinks it is on v1: conflict copy, nothing lost.
R=$(upload "$NAME" "$TMP/a.bin" 1)
[ "$(jq -r .status <<<"$R")" = conflict ] && grep -q "bản xung đột" <<<"$(jq -r .path <<<"$R")" && pass "ghi đè từ bản cũ → tạo bản xung đột" || fail "xung đột: $R"

# Forged or tampered block upload is refused.
code=$(curl -s -o /dev/null -w '%{http_code}' -X PUT --data-binary 'evil' "$BASE/blocks/$(printf 'x' | sha256sum | cut -d' ' -f1)?exp=9999999999&sig=00")
[ "$code" = 403 ] && pass "block không có chữ ký hợp lệ bị từ chối" || fail "PUT giả trả $code"

# Restore v1: a new version (v3) whose bytes equal v1.
curl -fs "${H[@]}" "$BASE/api/files/$ID/restore" -d '{"version":1}' >/dev/null
curl -fs "${H[@]}" "$BASE/api/files/$ID/download" -o "$TMP/r.out"
cmp -s "$TMP/a.bin" "$TMP/r.out" && [ "$(curl -fs "${H[@]}" "$BASE/api/files/$ID" | jq .version)" = 3 ] && pass "khôi phục v1 thành v3" || fail "khôi phục"

# Long poll: a request held open returns as soon as another request commits.
CUR=$(curl -fs "${H[@]}" "$BASE/api/files" | jq .cursor)
( curl -fs "${H[@]}" "$BASE/api/changes?cursor=$CUR&wait=20" > "$TMP/poll.json" ) & POLL=$!
sleep 1; t0=$(date +%s%N)
curl -fs "${H[@]}" -X POST "$BASE/api/files/$ID/move" -d "{\"path\":\"$NAME.moved\"}" >/dev/null
wait $POLL; ms=$(( ($(date +%s%N) - t0) / 1000000 ))
[ "$(jq -r '.changes[0].kind' "$TMP/poll.json")" = move ] && [ "$ms" -lt 5000 ] && pass "long poll báo thay đổi sau ${ms} ms" || fail "long poll: $(cat "$TMP/poll.json")"

curl -fs "${H[@]}" -X DELETE "$BASE/api/files/$ID" -o /dev/null
T=$(curl -fs "${H[@]}" "$BASE/api/files?trash=1" | jq --argjson id "$ID" '[.files[] | select(.id==$id)] | length')
curl -fs "${H[@]}" -X POST "$BASE/api/files/$ID/undelete" -o /dev/null
L=$(curl -fs "${H[@]}" "$BASE/api/files" | jq --argjson id "$ID" '[.files[] | select(.id==$id)] | length')
[ "$T" = 1 ] && [ "$L" = 1 ] && pass "xoá vào thùng rác rồi lấy lại" || fail "thùng rác: $T $L"

S=$(curl -fs "${H[@]}" "$BASE/api/stats")
jq -e '.dedup_ratio > 1 and .stored_bytes > 0' <<<"$S" >/dev/null && pass "thống kê: bỏ trùng gấp $(jq '.dedup_ratio*100|round/100' <<<"$S") lần" || fail "thống kê: $S"

code=$(curl -s -o /dev/null -w '%{http_code}' "$BASE/api/files")
[ "$code" = 401 ] && pass "API không có token trả 401" || fail "không token trả $code"

echo "Kết quả: $ok đạt, $bad lỗi"
[ "$bad" = 0 ]
