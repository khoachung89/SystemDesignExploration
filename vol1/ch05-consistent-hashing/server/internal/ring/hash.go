// Package ring holds three ways to decide which node owns a key:
// plain modulo, a consistent-hash ring with virtual nodes, and rendezvous
// (highest random weight) hashing. Only the standard library is used.
package ring

import "hash/fnv"

// Hash maps a string to a point on a 64-bit circle.
//
// FNV-1a is fast but leaves similar inputs ("node-1#0", "node-1#1") close
// together in the high bits, so we run the result through the SplitMix64
// finalizer, which spreads every input bit across the whole output.
func Hash(s string) uint64 {
	h := fnv.New64a()
	_, _ = h.Write([]byte(s))
	return mix64(h.Sum64())
}

func mix64(x uint64) uint64 {
	x ^= x >> 30
	x *= 0xbf58476d1ce4e5b9
	x ^= x >> 27
	x *= 0x94d049bb133111eb
	x ^= x >> 31
	return x
}

// Position turns a hash into a fraction of the circle in [0, 1), handy for drawing.
func Position(h uint64) float64 {
	return float64(h>>11) / float64(uint64(1)<<53)
}
