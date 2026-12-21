// Package sim compares modulo, ring and rendezvous hashing on synthetic keys:
// how evenly they spread keys and how many keys move when a node joins or leaves.
package sim

import (
	"fmt"
	"math"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol1/ch05-consistent-hashing/server/internal/ring"
)

type Params struct {
	Nodes  int `json:"nodes"`
	VNodes int `json:"vnodes"`
	Keys   int `json:"keys"`
}

func (p *Params) Clamp() {
	p.Nodes = min(max(p.Nodes, 2), 50)
	p.VNodes = min(max(p.VNodes, 1), 1000)
	p.Keys = min(max(p.Keys, 100), 200000)
}

type Result struct {
	Strategy      string         `json:"strategy"`
	PerNode       map[string]int `json:"per_node"`
	StdDevPct     float64        `json:"stddev_pct"` // std dev of keys per node, as % of the mean
	MaxOverMean   float64        `json:"max_over_mean"`
	MovedOnAddPct float64        `json:"moved_on_add_pct"`    // % of keys whose primary changes when one node joins
	MovedOnRemPct float64        `json:"moved_on_remove_pct"` // ... when the last node leaves
	IdealMovePct  float64        `json:"ideal_move_pct"`      // 1/(N+1) for add
	LookupNs      float64        `json:"lookup_ns"`           // average cost of one Owners() call
}

type SweepPoint struct {
	VNodes    int     `json:"vnodes"`
	StdDevPct float64 `json:"stddev_pct"`
	Points    int     `json:"points"`
}

type Report struct {
	Params  Params       `json:"params"`
	Results []Result     `json:"results"`
	Sweep   []SweepPoint `json:"vnode_sweep"`
}

func names(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("node-%d", i+1)
	}
	return out
}

func keys(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("user:%07d", i)
	}
	return out
}

func build(kind string, vnodes int, nodes []string) ring.Strategy {
	switch kind {
	case "modulo":
		return ring.NewModulo(nodes)
	case "rendezvous":
		return ring.NewRendezvous(nodes)
	default:
		return ring.New(vnodes, nodes...)
	}
}

func primaries(s ring.Strategy, ks []string) []string {
	out := make([]string, len(ks))
	for i, k := range ks {
		out[i] = s.Owners(k, 1)[0]
	}
	return out
}

func diff(a, b []string) float64 {
	m := 0
	for i := range a {
		if a[i] != b[i] {
			m++
		}
	}
	return 100 * float64(m) / float64(len(a))
}

func stats(nodes []string, owners []string) (map[string]int, float64, float64) {
	per := make(map[string]int, len(nodes))
	for _, n := range nodes {
		per[n] = 0
	}
	for _, o := range owners {
		per[o]++
	}
	mean := float64(len(owners)) / float64(len(nodes))
	var sum, mx float64
	for _, c := range per {
		d := float64(c) - mean
		sum += d * d
		mx = max(mx, float64(c))
	}
	return per, 100 * math.Sqrt(sum/float64(len(nodes))) / mean, mx / mean
}

func Run(p Params) Report {
	p.Clamp()
	ks := keys(p.Keys)
	base := names(p.Nodes)
	plus := names(p.Nodes + 1)
	minus := names(p.Nodes - 1)

	rep := Report{Params: p}
	for _, kind := range []string{"modulo", "ring", "rendezvous"} {
		s := build(kind, p.VNodes, base)
		t0 := time.Now()
		own := primaries(s, ks)
		lookup := float64(time.Since(t0).Nanoseconds()) / float64(len(ks))
		per, sd, mom := stats(base, own)
		rep.Results = append(rep.Results, Result{
			Strategy:      kind,
			PerNode:       per,
			StdDevPct:     round(sd),
			MaxOverMean:   round(mom),
			MovedOnAddPct: round(diff(own, primaries(build(kind, p.VNodes, plus), ks))),
			MovedOnRemPct: round(diff(own, primaries(build(kind, p.VNodes, minus), ks))),
			IdealMovePct:  round(100 / float64(p.Nodes+1)),
			LookupNs:      round(lookup),
		})
	}
	// The sweep measures the share of the circle each node owns (exact, no key noise),
	// averaged over several differently named clusters, because one layout can be lucky or unlucky.
	const trials = 8
	for _, v := range []int{1, 5, 10, 25, 50, 100, 200, 500} {
		var total float64
		for t := range trials {
			ns := make([]string, p.Nodes)
			for i := range ns {
				ns[i] = fmt.Sprintf("trial%d-node-%d", t, i+1)
			}
			total += shareStdDev(ring.New(v, ns...), ns)
		}
		rep.Sweep = append(rep.Sweep, SweepPoint{VNodes: v, StdDevPct: round(total / trials), Points: v * p.Nodes})
	}
	return rep
}

func shareStdDev(r *ring.Ring, nodes []string) float64 {
	share := r.Share()
	mean := 1 / float64(len(nodes))
	var sum float64
	for _, n := range nodes {
		d := share[n] - mean
		sum += d * d
	}
	return 100 * math.Sqrt(sum/float64(len(nodes))) / mean
}

func round(f float64) float64 { return math.Round(f*100) / 100 }
