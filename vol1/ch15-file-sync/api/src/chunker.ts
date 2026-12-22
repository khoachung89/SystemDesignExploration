// Content-defined chunking (CDC), shared word for word by the API, the sync
// client and the browser (web/src/chunker.ts is a copy; a test checks that).
//
// Why not fixed 64 KB blocks? Insert one byte at the start of a file and every
// fixed block shifts, so every block hash changes and the whole file is
// uploaded again. CDC instead cuts where the *content* says so: a rolling
// "gear" hash over the last 32 bytes, and a cut wherever its top bits are all
// zero. An insert only moves the cuts next to it; later cuts land on the same
// bytes as before, so later chunks keep their hashes and are not re-sent.
//
// Sizes: never below MIN, never above MAX, about AVG on average. Before AVG we
// use a stricter mask (fewer cuts), after AVG a looser one (more cuts), which
// pulls chunk sizes towards AVG ("normalized chunking").

export const MIN = 16 * 1024;
export const AVG = 64 * 1024;
export const MAX = 256 * 1024;

const topBits = (n: number) => (0xffffffff << (32 - n)) >>> 0;
const MASK_STRICT = topBits(18); // ~1 cut per 256 KB of positions
const MASK_LOOSE = topBits(14); // ~1 cut per 16 KB of positions

// 256 pseudo-random 32-bit numbers from a fixed seed, so every program that
// includes this file computes the same table and the same cuts.
export const GEAR: Uint32Array = (() => {
  const t = new Uint32Array(256);
  let s = 0x5eed1234;
  for (let i = 0; i < 256; i++) {
    s = (s + 0x6d2b79f5) >>> 0;
    let z = s;
    z = Math.imul(z ^ (z >>> 15), z | 1) >>> 0;
    z = (z ^ (z + Math.imul(z ^ (z >>> 7), z | 61))) >>> 0;
    t[i] = (z ^ (z >>> 14)) >>> 0;
  }
  return t;
})();

/** Returns chunk end offsets for data (the last one is data.length). */
export function cdcCuts(data: Uint8Array): number[] {
  const cuts: number[] = [];
  let start = 0;
  const n = data.length;
  while (start < n) {
    const remaining = n - start;
    if (remaining <= MIN) {
      cuts.push(n);
      break;
    }
    const end = start + Math.min(remaining, MAX);
    const normal = start + Math.min(remaining, AVG);
    let h = 0;
    let i = start + MIN;
    let cut = end;
    // The hash needs a few bytes of history; prime it over the bytes just
    // before MIN so a cut at MIN depends on content, not on chunk start.
    for (let k = Math.max(start, i - 32); k < i; k++) h = ((h << 1) + GEAR[data[k]]) >>> 0;
    for (; i < normal; i++) {
      h = ((h << 1) + GEAR[data[i]]) >>> 0;
      if ((h & MASK_STRICT) === 0) {
        cut = i + 1;
        break;
      }
    }
    if (cut === end) {
      for (; i < end; i++) {
        h = ((h << 1) + GEAR[data[i]]) >>> 0;
        if ((h & MASK_LOOSE) === 0) {
          cut = i + 1;
          break;
        }
      }
    }
    cuts.push(cut);
    start = cut;
  }
  return cuts;
}

/** Fixed-size blocks, for comparison in the lab and the tests. */
export function fixedCuts(length: number, size = AVG): number[] {
  const cuts: number[] = [];
  for (let p = size; p < length; p += size) cuts.push(p);
  if (length > 0) cuts.push(length);
  return cuts;
}

/** Turns end offsets into [start, end) pairs. */
export function spans(cuts: number[]): Array<[number, number]> {
  let prev = 0;
  return cuts.map((c) => {
    const s: [number, number] = [prev, c];
    prev = c;
    return s;
  });
}
