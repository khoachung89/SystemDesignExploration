package graph

import (
	"container/heap"
	"errors"
	"math"
	"time"
)

// Speeds gives the live speed (km/h) on a segment, or ok=false when nobody
// has driven it recently. The router then falls back to the speed limit.
type Speeds func(tile string, edgeID int64) (kmh float64, ok bool)

type Step struct {
	Name     string  `json:"name"`
	Distance float64 `json:"distance_m"`
	Seconds  float64 `json:"duration_s"`
}

type Route struct {
	Points       [][2]float64 `json:"points"`
	Limits       []float64    `json:"limits"` // speed limit of the segment ending at Points[i+1]
	Distance     float64      `json:"distance_m"`
	Duration     float64      `json:"duration_s"` // using live speeds where known
	FreeFlow     float64      `json:"freeflow_s"` // same path at the speed limit
	Steps        []Step       `json:"steps"`
	Edges        []string     `json:"edges"` // "tile:edgeID", to price the path again later
	TilesUsed    int          `json:"tiles_used"`
	Expanded     int          `json:"nodes_expanded"`
	LiveSegments int          `json:"live_segments"`
	ComputeMs    float64      `json:"compute_ms"`
}

var ErrNoRoute = errors.New("no route between these points")
var ErrNoRoad = errors.New("no road near this point")

const maxKmh = 70.0 // fastest road in the city: keeps the A* estimate optimistic

// Snap finds the closest junction to a point, searching its tile and the eight around it.
func (s *Store) Snap(p Pos) (id int64, tile string, at Pos, err error) {
	d := s.Manifest.TileDeg
	best := math.Inf(1)
	for dy := -1; dy <= 1; dy++ {
		for dx := -1; dx <= 1; dx++ {
			tid := s.TileOf(p.Lat+float64(dy)*d, p.Lng+float64(dx)*d)
			t, e := s.Get(tid)
			if e != nil {
				return 0, "", Pos{}, e
			}
			for nid, np := range t.Nodes {
				if dd := Dist(p, np); dd < best {
					best, id, tile, at = dd, nid, tid, np
				}
			}
		}
	}
	if math.IsInf(best, 1) || best > 1500 {
		return 0, "", Pos{}, ErrNoRoad
	}
	return id, tile, at, nil
}

type item struct {
	node  int64
	tile  string
	f     float64
	index int
}
type pq []*item

func (q pq) Len() int           { return len(q) }
func (q pq) Less(i, j int) bool { return q[i].f < q[j].f }
func (q pq) Swap(i, j int)      { q[i], q[j] = q[j], q[i]; q[i].index = i; q[j].index = j }
func (q *pq) Push(x any)        { it := x.(*item); it.index = len(*q); *q = append(*q, it) }
func (q *pq) Pop() any          { old := *q; it := old[len(old)-1]; *q = old[:len(old)-1]; return it }

// Route runs A* from one point to another, costing each segment by travel
// time. With live=nil it plans on speed limits only.
func (s *Store) Route(from, to Pos, live Speeds) (*Route, error) {
	t0 := time.Now()
	src, srcTile, _, err := s.Snap(from)
	if err != nil {
		return nil, err
	}
	dst, _, dstPos, err := s.Snap(to)
	if err != nil {
		return nil, err
	}
	type prev struct {
		edge Edge
		tile string
	}
	g := map[int64]float64{src: 0}
	came := map[int64]prev{}
	tileOf := map[int64]string{src: srcTile}
	posOf := map[int64]Pos{}
	tiles := map[string]bool{}
	done := map[int64]bool{}
	open := &pq{{node: src, tile: srcTile, f: 0}}
	expanded := 0
	for open.Len() > 0 {
		cur := heap.Pop(open).(*item)
		if done[cur.node] {
			continue
		}
		done[cur.node] = true
		expanded++
		if cur.node == dst {
			break
		}
		t, err := s.Get(cur.tile)
		if err != nil {
			return nil, err
		}
		tiles[cur.tile] = true
		posOf[cur.node] = t.Nodes[cur.node]
		for _, e := range t.Out[cur.node] {
			kmh := e.Limit
			if live != nil {
				if v, ok := live(cur.tile, e.ID); ok {
					kmh = v
				}
			}
			cost := g[cur.node] + e.Len/(math.Max(kmh, 3)/3.6)
			if old, seen := g[e.To]; seen && old <= cost {
				continue
			}
			g[e.To] = cost
			came[e.To] = prev{e, cur.tile}
			tileOf[e.To] = e.ToTile
			nt, err := s.Get(e.ToTile)
			if err != nil {
				return nil, err
			}
			np := nt.Nodes[e.To]
			heap.Push(open, &item{node: e.To, tile: e.ToTile, f: cost + Dist(np, dstPos)/(maxKmh/3.6)})
		}
	}
	if !done[dst] {
		return nil, ErrNoRoute
	}

	// Walk back from the destination to rebuild the path.
	var path []prev
	for n := dst; n != src; n = came[n].edge.From {
		path = append(path, came[n])
	}
	r := &Route{TilesUsed: len(tiles), Expanded: expanded}
	first, _ := s.Get(srcTile)
	r.Points = append(r.Points, [2]float64{first.Nodes[src].Lat, first.Nodes[src].Lng})
	for i := len(path) - 1; i >= 0; i-- {
		p := path[i]
		kmh, isLive := p.edge.Limit, false
		if live != nil {
			kmh, isLive = live(p.tile, p.edge.ID)
			if !isLive {
				kmh = p.edge.Limit
			}
		}
		if isLive {
			r.LiveSegments++
		}
		sec := p.edge.Len / (math.Max(kmh, 3) / 3.6)
		r.Distance += p.edge.Len
		r.Duration += sec
		r.FreeFlow += p.edge.Len / (p.edge.Limit / 3.6)
		r.Edges = append(r.Edges, p.tile+":"+itoa(p.edge.ID))
		nt, _ := s.Get(p.edge.ToTile)
		np := nt.Nodes[p.edge.To]
		r.Points = append(r.Points, [2]float64{np.Lat, np.Lng})
		r.Limits = append(r.Limits, p.edge.Limit)
		if n := len(r.Steps); n > 0 && r.Steps[n-1].Name == p.edge.Name {
			r.Steps[n-1].Distance += p.edge.Len
			r.Steps[n-1].Seconds += sec
		} else {
			r.Steps = append(r.Steps, Step{Name: p.edge.Name, Distance: p.edge.Len, Seconds: sec})
		}
	}
	for i := range r.Steps {
		r.Steps[i].Distance = math.Round(r.Steps[i].Distance)
		r.Steps[i].Seconds = math.Round(r.Steps[i].Seconds)
	}
	r.Distance, r.Duration, r.FreeFlow = math.Round(r.Distance), math.Round(r.Duration), math.Round(r.FreeFlow)
	r.ComputeMs = math.Round(float64(time.Since(t0).Microseconds())/10) / 100
	return r, nil
}

// Price works out how long an already-chosen path takes with today's speeds,
// so a client driving it can ask "is my route still the best one?".
func (s *Store) Price(edges []string, live Speeds) (seconds float64, err error) {
	for _, ref := range edges {
		tile, id, ok := splitRef(ref)
		if !ok {
			return 0, errors.New("bad segment reference")
		}
		t, err := s.Get(tile)
		if err != nil {
			return 0, err
		}
		found := false
		for _, list := range t.Out {
			for _, e := range list {
				if e.ID == id {
					kmh := e.Limit
					if live != nil {
						if v, ok := live(tile, id); ok {
							kmh = v
						}
					}
					seconds += e.Len / (math.Max(kmh, 3) / 3.6)
					found = true
				}
			}
		}
		if !found {
			return 0, errors.New("unknown segment " + ref)
		}
	}
	return math.Round(seconds), nil
}

func itoa(n int64) string {
	if n == 0 {
		return "0"
	}
	var b [20]byte
	i := len(b)
	for n > 0 {
		i--
		b[i] = byte('0' + n%10)
		n /= 10
	}
	return string(b[i:])
}

func splitRef(ref string) (string, int64, bool) {
	for i := len(ref) - 1; i >= 0; i-- {
		if ref[i] == ':' {
			var n int64
			for _, c := range ref[i+1:] {
				if c < '0' || c > '9' {
					return "", 0, false
				}
				n = n*10 + int64(c-'0')
			}
			return ref[:i], n, i+1 < len(ref)
		}
	}
	return "", 0, false
}
