package vclock

import "testing"

func TestCompare(t *testing.T) {
	a := Clock{}.Increment("n1") // n1:1
	b := a.Increment("n1")       // n1:2, saw a
	c := a.Increment("n2")       // n1:1,n2:1, saw a but not b
	cases := []struct {
		x, y Clock
		want Order
	}{
		{a, a, Equal}, {a, b, Before}, {b, a, After}, {b, c, Concurrent}, {Merge(b, c).Increment("n3"), c, After},
	}
	for _, tc := range cases {
		if got := Compare(tc.x, tc.y); got != tc.want {
			t.Errorf("Compare(%v, %v) = %v, want %v", tc.x, tc.y, got, tc.want)
		}
	}
	if Clock(nil).String() != "" || b.String() != "n1:2" {
		t.Fatalf("String: %q", b.String())
	}
}
