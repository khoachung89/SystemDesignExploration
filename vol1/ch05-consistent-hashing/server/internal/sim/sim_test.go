package sim

import "testing"

func TestRunComparesStrategies(t *testing.T) {
	rep := Run(Params{Nodes: 5, VNodes: 150, Keys: 20000})
	by := map[string]Result{}
	for _, r := range rep.Results {
		by[r.Strategy] = r
	}
	if by["modulo"].MovedOnAddPct < 70 {
		t.Fatalf("modulo should move most keys on add, got %.1f%%", by["modulo"].MovedOnAddPct)
	}
	for _, s := range []string{"ring", "rendezvous"} {
		if m := by[s].MovedOnAddPct; m < 10 || m > 25 {
			t.Fatalf("%s moved %.1f%% on add, want close to %.1f%%", s, m, by[s].IdealMovePct)
		}
	}
	first, last := rep.Sweep[0], rep.Sweep[len(rep.Sweep)-1]
	if last.StdDevPct >= first.StdDevPct/3 {
		t.Fatalf("more virtual nodes should spread load much better: %v vs %v", first, last)
	}
}
