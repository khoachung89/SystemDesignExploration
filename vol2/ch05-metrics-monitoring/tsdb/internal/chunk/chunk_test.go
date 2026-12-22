package chunk

import (
	"math"
	"math/rand"
	"testing"
)

func roundTrip(t *testing.T, ts []int64, vs []float64) *Chunk {
	t.Helper()
	a := NewAppender()
	for i := range ts {
		a.Append(ts[i], vs[i])
	}
	c := a.Seal()
	i := 0
	c.Iterate(func(tt int64, v float64) bool {
		if tt != ts[i] || (v != vs[i] && !(math.IsNaN(v) && math.IsNaN(vs[i]))) {
			t.Fatalf("sample %d: got (%d,%v) want (%d,%v)", i, tt, v, ts[i], vs[i])
		}
		i++
		return true
	})
	if i != len(ts) {
		t.Fatalf("read %d of %d", i, len(ts))
	}
	return c
}

func TestSteadyCounter(t *testing.T) {
	var ts []int64
	var vs []float64
	v := 1000.0
	for i := 0; i < 120; i++ {
		ts = append(ts, 1_700_000_000_000+int64(i)*5000)
		v += float64(rand.Intn(20))
		vs = append(vs, v)
	}
	c := roundTrip(t, ts, vs)
	if c.BytesPerSample() > 3 {
		t.Fatalf("expected strong compression, got %.2f bytes/sample", c.BytesPerSample())
	}
	t.Logf("steady counter: %.2f bytes/sample (raw would be 16)", c.BytesPerSample())
}

func TestJitterAndOddValues(t *testing.T) {
	r := rand.New(rand.NewSource(7))
	var ts []int64
	var vs []float64
	now := int64(1_700_000_000_000)
	for i := 0; i < 500; i++ {
		now += 5000 + int64(r.Intn(400)-200)
		if i%97 == 0 {
			now += 3_000_000 // a gap: big delta-of-delta
		}
		ts = append(ts, now)
		switch i % 5 {
		case 0:
			vs = append(vs, r.Float64())
		case 1:
			vs = append(vs, -r.NormFloat64()*1e9)
		case 2:
			vs = append(vs, 0)
		case 3:
			vs = append(vs, math.Inf(1))
		default:
			vs = append(vs, math.NaN())
		}
	}
	roundTrip(t, ts, vs)
}

func TestEmptyAndOne(t *testing.T) {
	a := NewAppender()
	n := 0
	a.Seal().Iterate(func(int64, float64) bool { n++; return true })
	if n != 0 {
		t.Fatal("empty chunk yielded samples")
	}
	roundTrip(t, []int64{42}, []float64{3.5})
	roundTrip(t, []int64{42, 47}, []float64{3.5, 3.5})
}
