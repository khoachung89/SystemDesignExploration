// Reed–Solomon erasure coding over GF(2^8), written out so it can be read.
//
// A chunk is cut into k data shards; m parity shards are computed from them.
// Any k of the k+m shards are enough to rebuild the chunk. With k=4, m=2 the
// chunk survives the loss of any two nodes while storing 1.5x its size,
// instead of 3x for three full copies.

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
{
  let x = 1;
  for (let i = 0; i < 255; i++) {
    EXP[i] = x;
    LOG[x] = i;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d; // the field's reducing polynomial
  }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
}

export const mul = (a: number, b: number) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
export const inv = (a: number) => {
  if (a === 0) throw new Error("no inverse of 0");
  return EXP[255 - LOG[a]];
};

// Rows of the generator: the first k rows copy the data (identity), the last
// m rows are a Cauchy matrix. With this shape every k x k pick of rows can be
// inverted, which is exactly "any k shards rebuild the data".
function generator(k: number, m: number): number[][] {
  const rows: number[][] = [];
  for (let i = 0; i < k; i++) rows.push(Array.from({ length: k }, (_, j) => (i === j ? 1 : 0)));
  for (let i = 0; i < m; i++) rows.push(Array.from({ length: k }, (_, j) => inv((k + i) ^ j)));
  return rows;
}

function invert(mat: number[][]): number[][] {
  const n = mat.length;
  const a = mat.map((row, i) => [...row, ...Array.from({ length: n }, (_, j) => (i === j ? 1 : 0))]);
  for (let col = 0; col < n; col++) {
    let p = col;
    while (p < n && a[p][col] === 0) p++;
    if (p === n) throw new Error("matrix not invertible");
    [a[col], a[p]] = [a[p], a[col]];
    const f = inv(a[col][col]);
    for (let j = 0; j < 2 * n; j++) a[col][j] = mul(a[col][j], f);
    for (let r = 0; r < n; r++) {
      if (r === col || a[r][col] === 0) continue;
      const g = a[r][col];
      for (let j = 0; j < 2 * n; j++) a[r][j] ^= mul(g, a[col][j]);
    }
  }
  return a.map((row) => row.slice(n));
}

// out ^= coef * src, using one 256-entry row of the multiplication table.
function mulAdd(out: Uint8Array, src: Uint8Array, coef: number) {
  if (coef === 0) return;
  if (coef === 1) {
    for (let i = 0; i < src.length; i++) out[i] ^= src[i];
    return;
  }
  const t = new Uint8Array(256);
  for (let v = 1; v < 256; v++) t[v] = EXP[LOG[v] + LOG[coef]];
  for (let i = 0; i < src.length; i++) out[i] ^= t[src[i]];
}

export function shardSize(len: number, k: number) {
  return Math.max(1, Math.ceil(len / k));
}

export function encode(data: Uint8Array, k: number, m: number): Buffer[] {
  const size = shardSize(data.length, k);
  const shards: Buffer[] = [];
  for (let i = 0; i < k; i++) {
    const s = Buffer.alloc(size);
    s.set(data.subarray(i * size, Math.min((i + 1) * size, data.length)));
    shards.push(s);
  }
  const g = generator(k, m);
  for (let p = 0; p < m; p++) {
    const out = Buffer.alloc(size);
    for (let i = 0; i < k; i++) mulAdd(out, shards[i], g[k + p][i]);
    shards.push(out);
  }
  return shards;
}

// shards[i] is null when that shard is lost. Returns the original bytes.
export function decode(shards: (Uint8Array | null)[], k: number, m: number, length: number): Buffer {
  const have = shards.map((s, i) => (s ? i : -1)).filter((i) => i >= 0);
  if (have.length < k) throw Object.assign(new Error(`chỉ còn ${have.length}/${k} mảnh cần để ghép lại`), { statusCode: 503 });
  const size = shardSize(length, k);
  const out = Buffer.alloc(k * size);
  if (have.slice(0, k).every((i, j) => i === j)) {
    for (let i = 0; i < k; i++) out.set(shards[i]!, i * size);
    return out.subarray(0, length);
  }
  const pick = have.slice(0, k);
  const g = generator(k, m);
  const d = invert(pick.map((i) => g[i]));
  for (let i = 0; i < k; i++) {
    const row = new Uint8Array(size);
    for (let j = 0; j < k; j++) mulAdd(row, shards[pick[j]]!, d[i][j]);
    out.set(row, i * size);
  }
  return out.subarray(0, length);
}

// Rebuild one lost shard (data or parity) from any k others.
export function rebuildShard(shards: (Uint8Array | null)[], k: number, m: number, length: number, index: number): Buffer {
  return encode(decode(shards, k, m, length), k, m)[index];
}
