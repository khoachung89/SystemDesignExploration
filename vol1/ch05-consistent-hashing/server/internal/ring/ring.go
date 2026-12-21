package ring

import (
	"fmt"
	"slices"
	"sort"
)

// Point is one virtual node: a position on the circle owned by a physical node.
type Point struct {
	Hash uint64
	Node string
}

// Ring is a consistent-hash ring. Each physical node is placed at
// vnodes*weight positions; a key belongs to the first point clockwise from it.
// A Ring is not safe for concurrent mutation: build a new one when membership
// changes (see Builder) and swap it in.
type Ring struct {
	vnodes  int
	weights map[string]int
	points  []Point
}

// New builds a ring where every node gets the same weight.
func New(vnodes int, nodes ...string) *Ring {
	r := &Ring{vnodes: max(vnodes, 1), weights: map[string]int{}}
	for _, n := range nodes {
		r.Add(n, 1)
	}
	return r
}

func (r *Ring) Name() string { return "ring" }
func (r *Ring) VNodes() int  { return r.vnodes }

// Add places a node on the ring. weight lets a bigger server take a bigger share.
func (r *Ring) Add(node string, weight int) {
	if _, ok := r.weights[node]; ok {
		r.Remove(node)
	}
	weight = max(weight, 1)
	r.weights[node] = weight
	for i := range r.vnodes * weight {
		r.points = append(r.points, Point{Hash(fmt.Sprintf("%s#%d", node, i)), node})
	}
	slices.SortFunc(r.points, func(a, b Point) int {
		switch {
		case a.Hash < b.Hash:
			return -1
		case a.Hash > b.Hash:
			return 1
		}
		// a tie between two nodes is astronomically rare; order by name to stay deterministic
		if a.Node < b.Node {
			return -1
		}
		if a.Node > b.Node {
			return 1
		}
		return 0
	})
}

// Remove takes a node and all its virtual nodes off the ring.
func (r *Ring) Remove(node string) {
	delete(r.weights, node)
	r.points = slices.DeleteFunc(r.points, func(p Point) bool { return p.Node == node })
}

// Nodes lists physical nodes, sorted by name.
func (r *Ring) Nodes() []string {
	out := make([]string, 0, len(r.weights))
	for n := range r.weights {
		out = append(out, n)
	}
	slices.Sort(out)
	return out
}

func (r *Ring) Weight(node string) int { return r.weights[node] }

// Points returns a copy of the sorted virtual nodes (for drawing the ring).
func (r *Ring) Points() []Point { return slices.Clone(r.points) }

// Owners walks clockwise from the key and collects the first n distinct physical
// nodes. The first is the primary; the rest are replicas.
func (r *Ring) Owners(key string, n int) []string {
	if len(r.points) == 0 || n <= 0 {
		return nil
	}
	n = min(n, len(r.weights))
	h := Hash(key)
	i := sort.Search(len(r.points), func(i int) bool { return r.points[i].Hash >= h })
	out := make([]string, 0, n)
	for step := 0; step < len(r.points) && len(out) < n; step++ {
		p := r.points[(i+step)%len(r.points)]
		if !slices.Contains(out, p.Node) {
			out = append(out, p.Node)
		}
	}
	return out
}

// Clone returns an independent copy (cheap enough for a few thousand points).
func (r *Ring) Clone() *Ring {
	w := make(map[string]int, len(r.weights))
	for k, v := range r.weights {
		w[k] = v
	}
	return &Ring{vnodes: r.vnodes, weights: w, points: slices.Clone(r.points)}
}

// Share returns the fraction of the circle each node owns as primary.
func (r *Ring) Share() map[string]float64 {
	out := map[string]float64{}
	if len(r.points) == 0 {
		return out
	}
	const full = float64(^uint64(0))
	for i, p := range r.points {
		prev := r.points[(i-1+len(r.points))%len(r.points)].Hash
		arc := p.Hash - prev // unsigned wrap-around gives the right arc for i == 0
		if len(r.points) == 1 {
			arc = ^uint64(0)
		}
		out[p.Node] += float64(arc) / full
	}
	return out
}
