// Package merkle builds a small hash tree over a node's keys so two replicas can
// find which keys differ by comparing a few hashes instead of every key.
//
// Keys are put in 2^depth buckets by hash. A leaf is the hash of its bucket's
// (key, versions) lines; each parent hashes its two children. Equal roots mean
// the replicas agree; otherwise walk down only the branches whose hashes differ.
package merkle

import (
	"crypto/sha256"
	"encoding/hex"
	"sort"

	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/ring"
)

const Depth = 6 // 64 buckets

type Tree struct {
	Levels [][]string `json:"levels"` // Levels[0] = root, Levels[Depth] = leaves
}

func Bucket(key string) int { return int(ring.Hash(key) >> (64 - Depth)) }

// Build takes key -> digest of its versions.
func Build(digests map[string]string) Tree {
	buckets := make([][]string, 1<<Depth)
	for k := range digests {
		b := Bucket(k)
		buckets[b] = append(buckets[b], k)
	}
	leaves := make([]string, 1<<Depth)
	for i, ks := range buckets {
		sort.Strings(ks)
		h := sha256.New()
		for _, k := range ks {
			h.Write([]byte(k + "=" + digests[k] + "\n"))
		}
		leaves[i] = hex.EncodeToString(h.Sum(nil))[:16]
	}
	levels := [][]string{leaves}
	for len(levels[0]) > 1 {
		prev := levels[0]
		next := make([]string, len(prev)/2)
		for i := range next {
			s := sha256.Sum256([]byte(prev[2*i] + prev[2*i+1]))
			next[i] = hex.EncodeToString(s[:])[:16]
		}
		levels = append([][]string{next}, levels...)
	}
	return Tree{Levels: levels}
}

func (t Tree) Root() string { return t.Levels[0][0] }

// Diff returns the leaf buckets that differ and how many hashes were compared to find them.
func Diff(a, b Tree) (buckets []int, compared int) {
	var walk func(level, i int)
	walk = func(level, i int) {
		compared++
		if a.Levels[level][i] == b.Levels[level][i] {
			return
		}
		if level == len(a.Levels)-1 {
			buckets = append(buckets, i)
			return
		}
		walk(level+1, 2*i)
		walk(level+1, 2*i+1)
	}
	walk(0, 0)
	return buckets, compared
}
