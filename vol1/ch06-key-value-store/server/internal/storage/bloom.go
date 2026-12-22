package storage

import "hash/fnv"

// Bloom is a bloom filter: "definitely not here" or "maybe here".
// Each SSTable has one, so a read can skip files that cannot hold the key.
type Bloom struct {
	bits []uint64
	k    int
}

// NewBloom sizes the filter for n keys at roughly 1% false positives (~10 bits per key, 7 hashes).
func NewBloom(n int) *Bloom {
	m := max(n*10, 64)
	return &Bloom{bits: make([]uint64, (m+63)/64), k: 7}
}

func (b *Bloom) idx(key string) (uint64, uint64) {
	h := fnv.New64a()
	_, _ = h.Write([]byte(key))
	x := h.Sum64()
	return x, (x >> 33) | 1 // double hashing: h1 + i*h2
}

func (b *Bloom) Add(key string) {
	h1, h2 := b.idx(key)
	m := uint64(len(b.bits) * 64)
	for i := range uint64(b.k) {
		p := (h1 + i*h2) % m
		b.bits[p/64] |= 1 << (p % 64)
	}
}

func (b *Bloom) MayContain(key string) bool {
	h1, h2 := b.idx(key)
	m := uint64(len(b.bits) * 64)
	for i := range uint64(b.k) {
		p := (h1 + i*h2) % m
		if b.bits[p/64]&(1<<(p%64)) == 0 {
			return false
		}
	}
	return true
}
