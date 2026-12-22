package storage

import (
	"testing"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/labels"
)

func testOpts() Options {
	return Options{BlockDuration: time.Minute, RawRetention: 3 * time.Minute, RollupRetention: time.Hour,
		RollupStep: 10 * time.Second, MergeSpan: 5 * time.Minute, ChunkSamples: 120, FlushGrace: time.Second}
}

func put(t *testing.T, db *DB, name, inst, typ string, ts int64, v float64) {
	t.Helper()
	ls := labels.FromMap(map[string]string{"__name__": name, "instance": inst})
	if _, err := db.Append([]Series{{Labels: ls, Type: typ, Samples: []Sample{{ts, v}}}}); err != nil {
		t.Fatal(err)
	}
}

func sel(db *DB, name string, mint, maxt int64) []Series {
	m, _ := labels.NewMatcher(labels.Equal, "__name__", name)
	return db.Select([]*labels.Matcher{m}, mint, maxt)
}

func TestWALReplayAfterCrash(t *testing.T) {
	dir := t.TempDir()
	db, _ := Open(dir, testOpts())
	base := time.Now().UnixMilli()
	for i := 0; i < 50; i++ {
		put(t, db, "jobs_total", "a", "counter", base+int64(i)*1000, float64(i))
	}
	db.Sync()
	// No Close: pretend the process was killed.
	db2, err := Open(dir, testOpts())
	if err != nil {
		t.Fatal(err)
	}
	got := sel(db2, "jobs_total", 0, base+1e9)
	if len(got) != 1 || len(got[0].Samples) != 50 {
		t.Fatalf("after replay: %+v", got)
	}
	if db2.Stats().WALReplayed == 0 {
		t.Fatal("expected replayed records")
	}
}

func TestOutOfOrderAndTooOld(t *testing.T) {
	db, _ := Open(t.TempDir(), testOpts())
	put(t, db, "x", "a", "gauge", 10_000, 1)
	put(t, db, "x", "a", "gauge", 9_000, 2)
	if db.Stats().OutOfOrder != 1 {
		t.Fatal("out-of-order sample was accepted")
	}
}

func TestFlushRollupRetentionAndMerge(t *testing.T) {
	dir := t.TempDir()
	o := testOpts()
	db, _ := Open(dir, o)
	start := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	// 8 minutes of a counter (+1/s) and a gauge, one sample every 5 s.
	for s := 0; s < 8*60; s += 5 {
		ts := start.Add(time.Duration(s) * time.Second).UnixMilli()
		put(t, db, "req_total", "a", "counter", ts, float64(s))
		put(t, db, "temp", "a", "gauge", ts, float64(s%60))
	}
	// Time passes: 7 windows are complete, raw retention keeps the last 3 min.
	db.Maintain(start.Add(8*time.Minute + 2*time.Second))
	st := db.Stats()
	raw, roll := 0, 0
	for _, b := range st.Blocks {
		if b.Resolution == "raw" {
			raw++
		} else {
			roll++
		}
	}
	if raw == 0 || raw > 4 {
		t.Fatalf("raw blocks: %d (%+v)", raw, st.Blocks)
	}
	if roll == 0 {
		t.Fatal("no rollup blocks")
	}
	// The counter is still readable from the very start, via rollups.
	got := sel(db, "req_total", start.UnixMilli(), start.Add(8*time.Minute).UnixMilli())
	if len(got) != 1 {
		t.Fatalf("select: %+v", got)
	}
	first := got[0].Samples[0]
	if first.T > start.Add(20*time.Second).UnixMilli() {
		t.Fatalf("history lost: first sample at +%ds", (first.T-start.UnixMilli())/1000)
	}
	// Rollup of a counter keeps the last value of each step.
	if first.V != 5 {
		t.Fatalf("rollup last value = %v, want 5", first.V)
	}
	// Reopen: blocks are loaded from disk.
	db.Close()
	db2, _ := Open(dir, o)
	if len(db2.Stats().Blocks) != len(st.Blocks) {
		t.Fatalf("blocks after reopen: %d vs %d", len(db2.Stats().Blocks), len(st.Blocks))
	}
}
