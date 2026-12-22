package query

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/labels"
	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/storage"
)

// Lookback is how far back an instant selector looks for the latest sample.
// A series that stops reporting disappears from results after this long.
const Lookback = 60 * time.Second

// Point is one value of one series at one evaluation time.
type Point struct {
	Labels labels.Labels
	V      float64
}

type Vector []Point

// Result of a range query: one row per series, aligned to the steps.
type Row struct {
	Metric map[string]string `json:"metric"`
	Values [][2]float64      `json:"values"` // [unix seconds, value]
}

type Engine struct {
	DB       *storage.DB
	MaxSteps int
}

type evaluator struct {
	db    *storage.DB
	cache map[*Selector][]storage.Series
	start int64
	end   int64
}

// Range evaluates expr at every step between start and end (inclusive).
func (e *Engine) Range(expr string, start, end time.Time, step time.Duration) ([]Row, error) {
	n, err := Parse(expr)
	if err != nil {
		return nil, err
	}
	if step <= 0 {
		return nil, fmt.Errorf("step must be positive")
	}
	steps := int(end.Sub(start)/step) + 1
	if e.MaxSteps > 0 && steps > e.MaxSteps {
		return nil, fmt.Errorf("too many points (%d > %d): use a larger step", steps, e.MaxSteps)
	}
	ev := &evaluator{db: e.DB, cache: map[*Selector][]storage.Series{}, start: start.UnixMilli(), end: end.UnixMilli()}
	rows := map[string]*Row{}
	var order []string
	for t := start; !t.After(end); t = t.Add(step) {
		v, err := ev.eval(n, t.UnixMilli())
		if err != nil {
			return nil, err
		}
		for _, p := range v {
			if math.IsNaN(p.V) || math.IsInf(p.V, 0) {
				continue
			}
			k := p.Labels.Key()
			r := rows[k]
			if r == nil {
				r = &Row{Metric: p.Labels.Map()}
				rows[k] = r
				order = append(order, k)
			}
			r.Values = append(r.Values, [2]float64{float64(t.Unix()) + float64(t.Nanosecond())/1e9, p.V})
		}
	}
	sort.Strings(order)
	out := make([]Row, 0, len(order))
	for _, k := range order {
		out = append(out, *rows[k])
	}
	return out, nil
}

// Instant evaluates expr once, at t.
func (e *Engine) Instant(expr string, t time.Time) (Vector, error) {
	n, err := Parse(expr)
	if err != nil {
		return nil, err
	}
	ev := &evaluator{db: e.DB, cache: map[*Selector][]storage.Series{}, start: t.UnixMilli(), end: t.UnixMilli()}
	return ev.eval(n, t.UnixMilli())
}

// fetch loads every sample a selector can need for the whole query, once.
func (ev *evaluator) fetch(s *Selector) []storage.Series {
	if got, ok := ev.cache[s]; ok {
		return got
	}
	back := Lookback.Milliseconds()
	if s.Range > 0 {
		back = s.Range.Milliseconds()
	}
	got := ev.db.Select(s.Matchers, ev.start-back, ev.end)
	ev.cache[s] = got
	return got
}

// window returns the samples of one series in (from, to].
func window(smp []storage.Sample, from, to int64) []storage.Sample {
	lo := sort.Search(len(smp), func(i int) bool { return smp[i].T > from })
	hi := sort.Search(len(smp), func(i int) bool { return smp[i].T > to })
	return smp[lo:hi]
}

func (ev *evaluator) eval(n Node, t int64) (Vector, error) {
	switch n := n.(type) {
	case *NumberLit:
		return Vector{{Labels: labels.Labels{}, V: n.V}}, nil
	case *Paren:
		return ev.eval(n.X, t)
	case *Selector:
		if n.Range > 0 {
			return nil, fmt.Errorf("%s: a range selector must be inside a function such as rate()", n.text)
		}
		var out Vector
		for _, s := range ev.fetch(n) {
			w := window(s.Samples, t-Lookback.Milliseconds(), t)
			if len(w) > 0 {
				out = append(out, Point{Labels: s.Labels, V: w[len(w)-1].V})
			}
		}
		return out, nil
	case *Call:
		return ev.call(n, t)
	case *Aggregate:
		in, err := ev.eval(n.X, t)
		if err != nil {
			return nil, err
		}
		return aggregate(n.Op, n.By, in), nil
	case *Binary:
		l, err := ev.eval(n.L, t)
		if err != nil {
			return nil, err
		}
		r, err := ev.eval(n.R, t)
		if err != nil {
			return nil, err
		}
		return binary(n.Op, l, r, isScalar(n.L), isScalar(n.R)), nil
	}
	return nil, fmt.Errorf("cannot evaluate %T", n)
}

func isScalar(n Node) bool {
	switch n := n.(type) {
	case *NumberLit:
		return true
	case *Paren:
		return isScalar(n.X)
	case *Binary:
		return isScalar(n.L) && isScalar(n.R)
	}
	return false
}

func (ev *evaluator) call(c *Call, t int64) (Vector, error) {
	if c.Fn == "histogram_quantile" {
		q := c.Args[0].(*NumberLit).V
		in, err := ev.eval(c.Args[1], t)
		if err != nil {
			return nil, err
		}
		return histogramQuantile(q, in), nil
	}
	sel := c.Args[0].(*Selector)
	from := t - sel.Range.Milliseconds()
	var out Vector
	for _, s := range ev.fetch(sel) {
		w := window(s.Samples, from, t)
		var v float64
		switch c.Fn {
		case "rate", "increase":
			if len(w) < 2 {
				continue
			}
			inc := counterIncrease(w)
			secs := float64(w[len(w)-1].T-w[0].T) / 1000
			if secs <= 0 {
				continue
			}
			// Scale the increase seen between the first and last sample up to
			// the whole window, so increase(x[1m]) means "per minute".
			perSec := inc / secs
			if c.Fn == "rate" {
				v = perSec
			} else {
				v = perSec * sel.Range.Seconds()
			}
		case "avg_over_time", "max_over_time", "min_over_time":
			if len(w) == 0 {
				continue
			}
			v = w[0].V
			sum := 0.0
			for _, x := range w {
				sum += x.V
				if c.Fn == "max_over_time" && x.V > v {
					v = x.V
				}
				if c.Fn == "min_over_time" && x.V < v {
					v = x.V
				}
			}
			if c.Fn == "avg_over_time" {
				v = sum / float64(len(w))
			}
		}
		out = append(out, Point{Labels: s.Labels.Without(labels.MetricName), V: v})
	}
	return out, nil
}

// counterIncrease adds up the growth of a counter, treating a drop as a restart
// of the process that owns it (the counter started again from zero).
func counterIncrease(w []storage.Sample) float64 {
	inc := 0.0
	for i := 1; i < len(w); i++ {
		d := w[i].V - w[i-1].V
		if d < 0 {
			d = w[i].V
		}
		inc += d
	}
	return inc
}

func aggregate(op string, by []string, in Vector) Vector {
	type group struct {
		ls       labels.Labels
		sum, val float64
		n        int
	}
	groups := map[string]*group{}
	var order []string
	for _, p := range in {
		ls := p.Labels.Keep(by...)
		k := ls.Key()
		g := groups[k]
		if g == nil {
			g = &group{ls: ls, val: p.V}
			groups[k] = g
			order = append(order, k)
		}
		g.sum += p.V
		g.n++
		if op == "max" && p.V > g.val {
			g.val = p.V
		}
		if op == "min" && p.V < g.val {
			g.val = p.V
		}
	}
	out := make(Vector, 0, len(order))
	for _, k := range order {
		g := groups[k]
		v := g.val
		switch op {
		case "sum":
			v = g.sum
		case "avg":
			v = g.sum / float64(g.n)
		case "count":
			v = float64(g.n)
		}
		out = append(out, Point{Labels: g.ls, V: v})
	}
	return out
}

func binary(op byte, l, r Vector, ls, rs bool) Vector {
	apply := func(a, b float64) float64 {
		switch op {
		case '+':
			return a + b
		case '-':
			return a - b
		case '*':
			return a * b
		default:
			if b == 0 {
				return math.NaN()
			}
			return a / b
		}
	}
	var out Vector
	switch {
	case ls && rs:
		if len(l) == 1 && len(r) == 1 {
			out = Vector{{Labels: labels.Labels{}, V: apply(l[0].V, r[0].V)}}
		}
	case rs:
		for _, p := range l {
			if len(r) == 1 {
				out = append(out, Point{Labels: p.Labels.Without(labels.MetricName), V: apply(p.V, r[0].V)})
			}
		}
	case ls:
		for _, p := range r {
			if len(l) == 1 {
				out = append(out, Point{Labels: p.Labels.Without(labels.MetricName), V: apply(l[0].V, p.V)})
			}
		}
	default:
		// One-to-one: pair series whose labels match exactly (ignoring the name).
		idx := map[string]Point{}
		for _, p := range r {
			idx[p.Labels.Without(labels.MetricName).Key()] = p
		}
		for _, p := range l {
			ls := p.Labels.Without(labels.MetricName)
			if q, ok := idx[ls.Key()]; ok {
				out = append(out, Point{Labels: ls, V: apply(p.V, q.V)})
			}
		}
	}
	return out
}

// histogramQuantile estimates a quantile from cumulative buckets: find the
// bucket where the rank falls and interpolate linearly inside it.
func histogramQuantile(q float64, in Vector) Vector {
	type bucket struct{ le, count float64 }
	groups := map[string][]bucket{}
	lsets := map[string]labels.Labels{}
	var order []string
	for _, p := range in {
		le, err := strconv.ParseFloat(p.Labels.Get("le"), 64)
		if err != nil {
			continue
		}
		ls := p.Labels.Without("le", labels.MetricName)
		k := ls.Key()
		if _, ok := groups[k]; !ok {
			order = append(order, k)
			lsets[k] = ls
		}
		groups[k] = append(groups[k], bucket{le, p.V})
	}
	var out Vector
	for _, k := range order {
		bs := groups[k]
		sort.Slice(bs, func(i, j int) bool { return bs[i].le < bs[j].le })
		total := bs[len(bs)-1].count
		if total <= 0 || !math.IsInf(bs[len(bs)-1].le, 1) {
			continue
		}
		rank := q * total
		v := math.NaN()
		prevLE, prevCount := 0.0, 0.0
		for _, b := range bs {
			if b.count >= rank {
				if math.IsInf(b.le, 1) {
					v = prevLE // beyond the last finite bucket: best we can say
				} else if b.count == prevCount {
					v = b.le
				} else {
					v = prevLE + (b.le-prevLE)*(rank-prevCount)/(b.count-prevCount)
				}
				break
			}
			prevLE, prevCount = b.le, b.count
		}
		out = append(out, Point{Labels: lsets[k], V: v})
	}
	return out
}
