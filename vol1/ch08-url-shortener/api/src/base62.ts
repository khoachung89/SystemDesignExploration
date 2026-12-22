// Base62 turns a number into a short code made of 0-9, a-z, A-Z.
// 62^7 ≈ 3.5 trillion codes fit in 7 characters.
export const ALPHABET = "0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
const BASE = 62n;

export function encode(n: bigint, minLength = 1): string {
  if (n < 0n) throw new Error("negative");
  let out = "";
  do {
    out = ALPHABET[Number(n % BASE)] + out;
    n /= BASE;
  } while (n > 0n);
  return out.padStart(minLength, "0");
}

export function decode(s: string): bigint {
  let n = 0n;
  for (const ch of s) {
    const i = ALPHABET.indexOf(ch);
    if (i < 0) throw new Error(`not base62: ${ch}`);
    n = n * BASE + BigInt(i);
  }
  return n;
}

// The "counter" strategy hands out 1, 2, 3, ... from a sequence. Encoded as is,
// codes would be 0000001, 0000002, ... and anyone could walk through every link.
// Multiplying by a number that shares no factor with 62^7 (here odd and not a
// multiple of 31) and taking the remainder is a bijection on [0, 62^7): every
// counter value still maps to a different code, but neighbours look unrelated.
export const SPACE = 62n ** 7n;
const MULT = 2_654_435_761n; // odd, not divisible by 31
const MULT_INV = modInverse(MULT, SPACE);

export function scramble(n: bigint): bigint {
  return (n * MULT) % SPACE;
}
export function unscramble(code: bigint): bigint {
  return (code * MULT_INV) % SPACE;
}

function modInverse(a: bigint, m: bigint): bigint {
  // Extended Euclid.
  let [oldR, r] = [a % m, m];
  let [oldS, s] = [1n, 0n];
  while (r !== 0n) {
    const q = oldR / r;
    [oldR, r] = [r, oldR - q * r];
    [oldS, s] = [s, oldS - q * s];
  }
  if (oldR !== 1n) throw new Error("not invertible");
  return ((oldS % m) + m) % m;
}
