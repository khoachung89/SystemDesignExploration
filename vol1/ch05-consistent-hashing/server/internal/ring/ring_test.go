package ring

import (
	"fmt"
	"math"
	"testing"
)

func keys(n int) []string {
	out := make([]string, n)
	for i := range out {
		out[i] = fmt.Sprintf("user:%06d", i)
	}
	return out
}

func moved(before, after Strategy, ks []string) float64 {
	m := 0
	for _, k := range ks {
		if before.Owners(k, 1)[0] != after.Owners(k, 1)[0] {
			m++
		}
	}
	return float64(m) / float64(len(ks))
}

func TestOwnersAreDistinctAndStable(t *testing.T) {
	r := New(100, "a", "b", "c", "d")
	for _, k := range keys(1000) {
		o := r.Owners(k, 3)
		if len(o) != 3 || o[0] == o[1] || o[1] == o[2] || o[0] == o[2] {
			t.Fatalf("%s: owners %v not 3 distinct nodes", k, o)
		}
		if again := r.Owners(k, 3); fmt.Sprint(again) != fmt.Sprint(o) {
			t.Fatalf("%s: owners changed between calls", k)
		}
	}
	if got := r.Owners("x", 10); len(got) != 4 {
		t.Fatalf("asking for more replicas than nodes should cap at node count, got %v", got)
	}
}

func TestAddingANodeMovesAboutOneOverN(t *testing.T) {
	ks := keys(20000)
	before := New(150, "n1", "n2", "n3", "n4")
	after := before.Clone()
	after.Add("n5", 1)
	got := moved(before, after, ks)
	// ideal is 1/5 = 20%; allow slack for randomness
	if got < 0.15 || got > 0.25 {
		t.Fatalf("ring moved %.1f%% of keys, want about 20%%", got*100)
	}
	// every moved key must have moved TO the new node, never between old nodes
	for _, k := range ks {
		b, a := before.Owners(k, 1)[0], after.Owners(k, 1)[0]
		if b != a && a != "n5" {
			t.Fatalf("%s moved from %s to %s; only moves to n5 are expected", k, b, a)
		}
	}
	mod := moved(NewModulo([]string{"n1", "n2", "n3", "n4"}), NewModulo([]string{"n1", "n2", "n3", "n4", "n5"}), ks)
	if mod < 0.7 {
		t.Fatalf("modulo moved only %.1f%%, expected ~80%%", mod*100)
	}
}

func TestRemovingANodeOnlyMovesItsKeys(t *testing.T) {
	ks := keys(10000)
	before := New(100, "n1", "n2", "n3", "n4")
	after := before.Clone()
	after.Remove("n2")
	for _, k := range ks {
		b, a := before.Owners(k, 1)[0], after.Owners(k, 1)[0]
		if b != a && b != "n2" {
			t.Fatalf("%s moved from %s though only n2 left", k, b)
		}
	}
}

func spread(s Strategy, ks []string) float64 {
	count := map[string]int{}
	for _, k := range ks {
		count[s.Owners(k, 1)[0]]++
	}
	mean := float64(len(ks)) / float64(len(s.Nodes()))
	var sum float64
	for _, n := range s.Nodes() {
		d := float64(count[n]) - mean
		sum += d * d
	}
	return math.Sqrt(sum/float64(len(s.Nodes()))) / mean
}

func TestMoreVirtualNodesEvenOutTheLoad(t *testing.T) {
	ks := keys(50000)
	nodes := []string{"n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"}
	few, many := spread(New(1, nodes...), ks), spread(New(200, nodes...), ks)
	if many >= few {
		t.Fatalf("200 vnodes (%.3f) should spread better than 1 vnode (%.3f)", many, few)
	}
	if many > 0.10 {
		t.Fatalf("with 200 vnodes the std dev should be under 10%% of the mean, got %.1f%%", many*100)
	}
}

func TestWeightGivesABiggerShare(t *testing.T) {
	r := New(100)
	r.Add("small", 1)
	r.Add("big", 3)
	share := r.Share()
	if share["big"] < 2*share["small"] {
		t.Fatalf("weight 3 node owns %.2f, weight 1 owns %.2f", share["big"], share["small"])
	}
	if total := share["big"] + share["small"]; math.Abs(total-1) > 1e-9 {
		t.Fatalf("shares should add up to 1, got %f", total)
	}
}

func TestRendezvousMinimalMovement(t *testing.T) {
	ks := keys(20000)
	got := moved(NewRendezvous([]string{"a", "b", "c", "d"}), NewRendezvous([]string{"a", "b", "c", "d", "e"}), ks)
	if got < 0.15 || got > 0.25 {
		t.Fatalf("rendezvous moved %.1f%%, want about 20%%", got*100)
	}
	o := NewRendezvous([]string{"a", "b", "c"}).Owners("k", 2)
	if len(o) != 2 || o[0] == o[1] {
		t.Fatalf("rendezvous owners %v", o)
	}
}

func BenchmarkRingOwners(b *testing.B) {
	r := New(200, "n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8")
	for i := 0; b.Loop(); i++ {
		r.Owners(fmt.Sprintf("k%d", i), 3)
	}
}

func BenchmarkRendezvousOwners(b *testing.B) {
	r := NewRendezvous([]string{"n1", "n2", "n3", "n4", "n5", "n6", "n7", "n8"})
	for i := 0; b.Loop(); i++ {
		r.Owners(fmt.Sprintf("k%d", i), 3)
	}
}
