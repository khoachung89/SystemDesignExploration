// Package trie is a prefix tree where every node keeps its own top-k
// completions, worked out once when the tree is built. A lookup then costs
// one walk down the prefix (length of the prefix) and no search below it.
package trie

import (
	"sort"
	"sync/atomic"

	"sd/ch13/suggest/internal/fold"
)

// Entry is one complete query and its popularity score.
type Entry struct {
	Text  string  `json:"text"`
	Score float64 `json:"score"`
}

type node struct {
	kids map[rune]*node
	own  []Entry // queries that end exactly here (several originals can fold to one key)
	top  []Entry
}

// Trie is immutable after Build; swap whole tries to update.
type Trie struct {
	root    *node
	k       int
	Version int64
	Size    int // number of queries
	Nodes   int
}

// Build makes a trie from entries, keeping the k best completions per node.
func Build(entries []Entry, k int, version int64) *Trie {
	t := &Trie{root: &node{}, k: k, Version: version, Size: len(entries)}
	for _, e := range entries {
		key := fold.Key(e.Text)
		if key == "" {
			continue
		}
		n := t.root
		for _, r := range key {
			if n.kids == nil {
				n.kids = map[rune]*node{}
			}
			c := n.kids[r]
			if c == nil {
				c = &node{}
				n.kids[r] = c
				t.Nodes++
			}
			n = c
		}
		n.own = append(n.own, e)
	}
	t.fill(t.root)
	return t
}

// fill computes top-k bottom-up: a node's best completions are the best of
// its own queries and its children's best lists.
func (t *Trie) fill(n *node) {
	cand := append([]Entry(nil), n.own...)
	for _, c := range n.kids {
		t.fill(c)
		cand = append(cand, c.top...)
	}
	sortEntries(cand)
	if len(cand) > t.k {
		cand = cand[:t.k]
	}
	n.top = cand
}

func sortEntries(es []Entry) {
	sort.Slice(es, func(i, j int) bool {
		if es[i].Score != es[j].Score {
			return es[i].Score > es[j].Score
		}
		return es[i].Text < es[j].Text
	})
}

// Lookup returns up to limit completions for prefix, and how many nodes it
// visited (the prefix length, to show the cost does not depend on data size).
func (t *Trie) Lookup(prefix string, limit int) ([]Entry, int) {
	key := fold.Prefix(prefix)
	if key == "" {
		return []Entry{}, 0
	}
	n, steps := t.root, 0
	for _, r := range key {
		n = n.kids[r]
		steps++
		if n == nil {
			return []Entry{}, steps
		}
	}
	if limit > len(n.top) {
		limit = len(n.top)
	}
	return append([]Entry{}, n.top[:limit]...), steps
}

// Scan is the naive alternative: check every query. Used to show why the
// trie keeps top-k per node.
func Scan(entries []Entry, prefix string, limit int) []Entry {
	key := fold.Prefix(prefix)
	var out []Entry
	for _, e := range entries {
		k := fold.Key(e.Text)
		if len(k) >= len(key) && k[:len(key)] == key {
			out = append(out, e)
		}
	}
	sortEntries(out)
	if len(out) > limit {
		out = out[:limit]
	}
	return out
}

// Holder lets readers use the current trie while a new one is built, then
// swaps it in one step.
type Holder struct{ p atomic.Pointer[Trie] }

func (h *Holder) Load() *Trie   { return h.p.Load() }
func (h *Holder) Store(t *Trie) { h.p.Store(t) }
