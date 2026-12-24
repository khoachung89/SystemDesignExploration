package storage

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"

	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/vclock"
)

func v(val string, c vclock.Clock) Version { return Version{Value: val, Clock: c} }

func TestReconcileKeepsOnlyConcurrent(t *testing.T) {
	a := vclock.Clock{}.Increment("n1")
	b := a.Increment("n1")
	c := a.Increment("n2")
	got := Reconcile([]Version{v("a", a)}, []Version{v("b", b), v("c", c)}, []Version{v("b", b)})
	if len(got) != 2 {
		t.Fatalf("want b and c as siblings, got %+v", got)
	}
}

func TestEngineSurvivesRestartAndFlushes(t *testing.T) {
	dir := t.TempDir()
	e, err := Open(dir, 10, 3)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 35 {
		k := fmt.Sprintf("k%02d", i)
		if _, err := e.Merge(k, []Version{v(k, vclock.Clock{}.Increment("n1"))}); err != nil {
			t.Fatal(err)
		}
	}
	st := e.Stats()
	if st.Flushes < 3 || st.Compactions < 1 || st.MemtableKeys != 5 {
		t.Fatalf("unexpected stats %+v", st)
	}
	// reopen: SSTables reload, WAL replays the 5 keys still in the memtable
	e2, err := Open(dir, 10, 3)
	if err != nil {
		t.Fatal(err)
	}
	for i := range 35 {
		k := fmt.Sprintf("k%02d", i)
		got, err := e2.Get(k)
		if err != nil || len(got) != 1 || got[0].Value != k {
			t.Fatalf("%s after restart: %+v %v", k, got, err)
		}
	}
	if got, _ := e2.Get("missing"); got != nil {
		t.Fatalf("missing key returned %+v", got)
	}
	if e2.Stats().BloomSkips == 0 {
		t.Fatal("bloom filter should have skipped at least one SSTable")
	}
}

func TestTornWALLineDoesNotEatTheNextWrite(t *testing.T) {
	dir := t.TempDir()
	put := func(k string) {
		e, err := Open(dir, 10, 3)
		if err != nil {
			t.Fatal(err)
		}
		defer e.wal.Close()
		if _, err := e.Merge(k, []Version{v(k, vclock.Clock{}.Increment("n1"))}); err != nil {
			t.Fatal(err)
		}
	}
	put("a")
	// power cut in the middle of an append
	f, err := os.OpenFile(filepath.Join(dir, "wal.jsonl"), os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		t.Fatal(err)
	}
	f.WriteString(`{"key":"half","vers`)
	f.Close()
	put("b")
	e, err := Open(dir, 10, 3)
	if err != nil {
		t.Fatal(err)
	}
	defer e.wal.Close()
	for _, k := range []string{"a", "b"} {
		if got, err := e.Get(k); err != nil || len(got) != 1 {
			t.Fatalf("%s lost: %+v %v", k, got, err)
		}
	}
}

func TestBloomNoFalseNegatives(t *testing.T) {
	b := NewBloom(1000)
	for i := range 1000 {
		b.Add(fmt.Sprint(i))
	}
	fp := 0
	for i := range 1000 {
		if !b.MayContain(fmt.Sprint(i)) {
			t.Fatalf("false negative for %d", i)
		}
		if b.MayContain(fmt.Sprint("x", i)) {
			fp++
		}
	}
	if fp > 50 {
		t.Fatalf("false positive rate too high: %d/1000", fp)
	}
}
