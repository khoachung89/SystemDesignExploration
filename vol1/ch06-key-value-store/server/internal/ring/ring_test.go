package ring

import "testing"

func TestOwnersAreDistinctAndStable(t *testing.T) {
	r := New(64, "a", "b", "c", "d", "e")
	for _, k := range []string{"cart:1", "user:42", "x"} {
		o := r.Owners(k, 3)
		if len(o) != 3 {
			t.Fatalf("%s: want 3 owners, got %v", k, o)
		}
		seen := map[string]bool{}
		for _, n := range o {
			if seen[n] {
				t.Fatalf("%s: duplicate owner in %v", k, o)
			}
			seen[n] = true
		}
		if again := r.Owners(k, 3); again[0] != o[0] || again[2] != o[2] {
			t.Fatalf("%s: owners not stable", k)
		}
		if w := r.Walk(k); len(w) != 5 || w[0] != o[0] {
			t.Fatalf("%s: walk %v does not start with owners %v", k, w, o)
		}
	}
}

func TestOwnersCappedAtClusterSize(t *testing.T) {
	if o := New(8, "a", "b").Owners("k", 3); len(o) != 2 {
		t.Fatalf("want 2 owners on a 2-node ring, got %v", o)
	}
}
