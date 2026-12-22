package merkle

import (
	"fmt"
	"testing"
)

func TestDiffFindsTheChangedBucket(t *testing.T) {
	a, b := map[string]string{}, map[string]string{}
	for i := range 1000 {
		k := fmt.Sprintf("key-%d", i)
		a[k], b[k] = "v1", "v1"
	}
	if Build(a).Root() != Build(b).Root() {
		t.Fatal("equal data, different roots")
	}
	b["key-42"] = "v2"
	got, compared := Diff(Build(a), Build(b))
	if len(got) != 1 || got[0] != Bucket("key-42") {
		t.Fatalf("want bucket %d, got %v", Bucket("key-42"), got)
	}
	if compared > 2*Depth+1 {
		t.Fatalf("compared %d hashes; a single change should need about 2 per level", compared)
	}
}
