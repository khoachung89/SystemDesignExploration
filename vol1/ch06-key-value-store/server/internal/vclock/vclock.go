// Package vclock implements vector clocks: one counter per node that coordinated
// a write. Comparing two clocks tells whether one write saw the other
// (it happened after) or whether they were made without knowing about each other
// (concurrent, a real conflict the application must resolve).
package vclock

import (
	"fmt"
	"maps"
	"slices"
	"strings"
)

type Clock map[string]uint64

type Order int

const (
	Equal Order = iota
	Before
	After
	Concurrent
)

func (o Order) String() string {
	return [...]string{"equal", "before", "after", "concurrent"}[o]
}

func (c Clock) Copy() Clock { return maps.Clone(c) }

// Increment returns a copy with node's counter raised by one.
func (c Clock) Increment(node string) Clock {
	out := c.Copy()
	if out == nil {
		out = Clock{}
	}
	out[node]++
	return out
}

// Merge returns the element-wise maximum: a clock that has seen both.
func Merge(clocks ...Clock) Clock {
	out := Clock{}
	for _, c := range clocks {
		for k, v := range c {
			out[k] = max(out[k], v)
		}
	}
	return out
}

// Compare says how a relates to b.
func Compare(a, b Clock) Order {
	less, greater := false, false
	for _, k := range keys(a, b) {
		switch {
		case a[k] < b[k]:
			less = true
		case a[k] > b[k]:
			greater = true
		}
	}
	switch {
	case less && greater:
		return Concurrent
	case less:
		return Before
	case greater:
		return After
	}
	return Equal
}

// Descends reports whether a has seen everything b has (a >= b).
func Descends(a, b Clock) bool {
	o := Compare(a, b)
	return o == After || o == Equal
}

func keys(a, b Clock) []string {
	set := map[string]bool{}
	for k := range a {
		set[k] = true
	}
	for k := range b {
		set[k] = true
	}
	return slices.Sorted(maps.Keys(set))
}

// String prints a clock as "node-1:2,node-3:1", the form the UI shows.
func (c Clock) String() string {
	parts := make([]string, 0, len(c))
	for _, k := range slices.Sorted(maps.Keys(c)) {
		parts = append(parts, fmt.Sprintf("%s:%d", k, c[k]))
	}
	return strings.Join(parts, ",")
}
