package query

import (
	"math"
	"testing"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/labels"
	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/storage"
)

func fixture(t *testing.T) (*Engine, time.Time) {
	db, err := storage.Open(t.TempDir(), storage.Options{BlockDuration: time.Hour, RawRetention: time.Hour,
		RollupRetention: time.Hour, RollupStep: time.Minute, MergeSpan: time.Hour, ChunkSamples: 120, FlushGrace: time.Second})
	if err != nil {
		t.Fatal(err)
	}
	t0 := time.Date(2026, 1, 1, 0, 0, 0, 0, time.UTC)
	add := func(m map[string]string, typ string, f func(sec int) float64) {
		var smp []storage.Sample
		for s := 0; s <= 600; s += 10 {
			smp = append(smp, storage.Sample{T: t0.Add(time.Duration(s) * time.Second).UnixMilli(), V: f(s)})
		}
		db.Append([]storage.Series{{Labels: labels.FromMap(m), Type: typ, Samples: smp}})
	}
	// checkout: 10 req/s of which 1 is a 500; search: 4 req/s, all 200.
	add(map[string]string{"__name__": "http_requests_total", "service": "checkout", "status": "200"}, "counter", func(s int) float64 { return float64(9 * s) })
	add(map[string]string{"__name__": "http_requests_total", "service": "checkout", "status": "500"}, "counter", func(s int) float64 { return float64(s) })
	add(map[string]string{"__name__": "http_requests_total", "service": "search", "status": "200"}, "counter",
		func(s int) float64 {
			if s >= 300 { // the process restarted just before 5 min: its counter began again at 0
				return float64(4 * (s - 290))
			}
			return float64(4 * s)
		})
	// Latency histogram: 50% under 0.1 s, 90% under 0.5 s, all under 1 s.
	for le, frac := range map[string]float64{"0.1": 0.5, "0.5": 0.9, "1": 1, "+Inf": 1} {
		f := frac
		add(map[string]string{"__name__": "latency_seconds_bucket", "service": "checkout", "le": le}, "counter", func(s int) float64 { return f * 10 * float64(s) })
	}
	add(map[string]string{"__name__": "cpu", "instance": "a"}, "gauge", func(s int) float64 { return float64(s % 100) })
	return &Engine{DB: db, MaxSteps: 11000}, t0
}

func one(t *testing.T, e *Engine, at time.Time, q string) Vector {
	t.Helper()
	v, err := e.Instant(q, at)
	if err != nil {
		t.Fatalf("%s: %v", q, err)
	}
	return v
}

func near(a, b float64) bool { return math.Abs(a-b) < 1e-6 }

func TestRateAndAggregation(t *testing.T) {
	e, t0 := fixture(t)
	at := t0.Add(4 * time.Minute)
	v := one(t, e, at, `sum by (service) (rate(http_requests_total[1m]))`)
	got := map[string]float64{}
	for _, p := range v {
		got[p.Labels.Get("service")] = p.V
	}
	if !near(got["checkout"], 10) || !near(got["search"], 4) {
		t.Fatalf("rates: %v", got)
	}
	ratio := one(t, e, at, `sum by (service) (rate(http_requests_total{status=~"5.."}[1m])) / sum by (service) (rate(http_requests_total[1m]))`)
	if len(ratio) != 1 || !near(ratio[0].V, 0.1) {
		t.Fatalf("error ratio: %+v", ratio)
	}
}

func TestCounterReset(t *testing.T) {
	e, t0 := fixture(t)
	v := one(t, e, t0.Add(5*time.Minute+20*time.Second), `rate(http_requests_total{service="search"}[1m])`)
	if len(v) != 1 || v[0].V < 3.5 || v[0].V > 4.5 {
		t.Fatalf("rate across a restart should stay near 4/s, got %+v", v)
	}
}

func TestHistogramQuantile(t *testing.T) {
	e, t0 := fixture(t)
	v := one(t, e, t0.Add(4*time.Minute), `histogram_quantile(0.5, sum by (le) (rate(latency_seconds_bucket[1m])))`)
	if len(v) != 1 || !near(v[0].V, 0.1) {
		t.Fatalf("p50: %+v", v)
	}
	v = one(t, e, t0.Add(4*time.Minute), `histogram_quantile(0.95, sum by (le) (rate(latency_seconds_bucket[1m])))`)
	if len(v) != 1 || !near(v[0].V, 0.75) {
		t.Fatalf("p95 should interpolate to 0.75, got %+v", v)
	}
}

func TestRangeAndErrors(t *testing.T) {
	e, t0 := fixture(t)
	rows, err := e.Range(`max_over_time(cpu[30s]) * 2`, t0.Add(time.Minute), t0.Add(2*time.Minute), 15*time.Second)
	if err != nil || len(rows) != 1 || len(rows[0].Values) != 5 {
		t.Fatalf("range: %v %+v", err, rows)
	}
	for _, bad := range []string{`rate(cpu)`, `cpu[1m]`, `sum by (x (cpu)`, `nope(cpu[1m])`, `cpu{a="b"`, `cpu{a=~"("}`} {
		if _, err := e.Instant(bad, t0); err == nil {
			t.Errorf("expected error for %s", bad)
		}
	}
}
