// Package ring is a small consistent-hash ring (see chapter 5 for the full version).
package ring

import (
	"fmt"
	"hash/fnv"
	"slices"
	"sort"
)

func Hash(s string) uint64 {
	h := fnv.New64a()
	_, _ = h.Write([]byte(s))
	x := h.Sum64()
	x ^= x >> 30
	x *= 0xbf58476d1ce4e5b9
	x ^= x >> 27
	x *= 0x94d049bb133111eb
	x ^= x >> 31
	return x
}

type point struct {
	h    uint64
	node string
}

type Ring struct{ points []point }

func New(vnodes int, nodes ...string) *Ring {
	r := &Ring{}
	for _, n := range nodes {
		for i := range vnodes {
			r.points = append(r.points, point{Hash(fmt.Sprintf("%s#%d", n, i)), n})
		}
	}
	slices.SortFunc(r.points, func(a, b point) int {
		if a.h < b.h {
			return -1
		}
		if a.h > b.h {
			return 1
		}
		return 0
	})
	return r
}

// Walk returns every distinct node in clockwise order starting at the key.
// The first N entries are the key's "preference list"; the rest are the
// stand-ins used when some of those N are unreachable (sloppy quorum).
func (r *Ring) Walk(key string) []string {
	if len(r.points) == 0 {
		return nil
	}
	h := Hash(key)
	i := sort.Search(len(r.points), func(i int) bool { return r.points[i].h >= h })
	var out []string
	for step := range len(r.points) {
		n := r.points[(i+step)%len(r.points)].node
		if !slices.Contains(out, n) {
			out = append(out, n)
		}
	}
	return out
}

// Owners is the first n nodes of Walk.
func (r *Ring) Owners(key string, n int) []string {
	w := r.Walk(key)
	return w[:min(n, len(w))]
}
