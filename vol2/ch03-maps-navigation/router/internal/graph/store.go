// Package graph loads routing tiles on demand and finds routes over them.
package graph

import (
	"container/list"
	"encoding/json"
	"fmt"
	"math"
	"net/http"
	"sync"
	"sync/atomic"
	"time"
)

type Edge struct {
	ID     int64
	From   int64
	To     int64
	ToTile string
	Len    float64 // metres
	Limit  float64 // km/h
	Class  string
	Name   string
}

type Pos struct{ Lat, Lng float64 }

type Tile struct {
	ID    string
	Nodes map[int64]Pos
	Out   map[int64][]Edge // segments leaving each junction
}

type Manifest struct {
	TileDeg float64      `json:"tile_deg"`
	Tiles   []string     `json:"tiles"`
	Nodes   int          `json:"nodes"`
	Edges   int          `json:"edges"`
	BBox    [4]float64   `json:"bbox"`
	River   [][2]float64 `json:"river"`
}

// Store fetches tiles over HTTP from the object store and keeps the most
// recently used ones in memory. A trip across town touches a handful of
// tiles; the rest of the map is never loaded.
type Store struct {
	base     string
	capacity int
	client   *http.Client

	mu       sync.Mutex
	lru      *list.List // front = most recent; values are *Tile
	byID     map[string]*list.Element
	inflight map[string]chan struct{}

	Manifest Manifest
	Loads    atomic.Int64
	Hits     atomic.Int64
	Evicted  atomic.Int64
}

func NewStore(base string, capacity int) *Store {
	return &Store{base: base, capacity: capacity, client: &http.Client{Timeout: 5 * time.Second},
		lru: list.New(), byID: map[string]*list.Element{}, inflight: map[string]chan struct{}{}}
}

func (s *Store) LoadManifest() error {
	for attempt := 0; ; attempt++ {
		r, err := s.client.Get(s.base + "/manifest.json")
		if err == nil && r.StatusCode == 200 {
			defer r.Body.Close()
			return json.NewDecoder(r.Body).Decode(&s.Manifest)
		}
		if r != nil {
			r.Body.Close()
		}
		if attempt == 60 {
			return fmt.Errorf("manifest not available at %s", s.base)
		}
		time.Sleep(2 * time.Second) // the builder job may still be running
	}
}

func (s *Store) TileOf(lat, lng float64) string {
	d := s.Manifest.TileDeg
	return fmt.Sprintf("%d_%d", int(math.Floor(lat/d)), int(math.Floor(lng/d)))
}

// Get returns a tile, fetching it if needed. Two requests for the same
// missing tile share one fetch. A tile that doesn't exist (open country,
// outside the city) comes back empty, not as an error.
func (s *Store) Get(id string) (*Tile, error) {
	for {
		s.mu.Lock()
		if el, ok := s.byID[id]; ok {
			s.lru.MoveToFront(el)
			s.mu.Unlock()
			s.Hits.Add(1)
			return el.Value.(*Tile), nil
		}
		if ch, ok := s.inflight[id]; ok {
			s.mu.Unlock()
			<-ch
			continue
		}
		ch := make(chan struct{})
		s.inflight[id] = ch
		s.mu.Unlock()

		t, err := s.fetch(id)
		s.mu.Lock()
		delete(s.inflight, id)
		if err == nil {
			s.byID[id] = s.lru.PushFront(t)
			for s.lru.Len() > s.capacity {
				old := s.lru.Back()
				s.lru.Remove(old)
				delete(s.byID, old.Value.(*Tile).ID)
				s.Evicted.Add(1)
			}
		}
		s.mu.Unlock()
		close(ch)
		return t, err
	}
}

func (s *Store) fetch(id string) (*Tile, error) {
	s.Loads.Add(1)
	t := &Tile{ID: id, Nodes: map[int64]Pos{}, Out: map[int64][]Edge{}}
	r, err := s.client.Get(s.base + "/" + id + ".json")
	if err != nil {
		return nil, err
	}
	defer r.Body.Close()
	if r.StatusCode == 404 {
		return t, nil
	}
	if r.StatusCode != 200 {
		return nil, fmt.Errorf("tile %s: HTTP %d", id, r.StatusCode)
	}
	var raw struct {
		Nodes [][3]float64 `json:"nodes"`
		Edges [][]any      `json:"edges"`
	}
	if err := json.NewDecoder(r.Body).Decode(&raw); err != nil {
		return nil, fmt.Errorf("tile %s: %w", id, err)
	}
	for _, n := range raw.Nodes {
		t.Nodes[int64(n[0])] = Pos{n[1], n[2]}
	}
	for _, e := range raw.Edges {
		if len(e) < 8 {
			continue
		}
		ed := Edge{ID: int64(e[0].(float64)), From: int64(e[1].(float64)), To: int64(e[2].(float64)), ToTile: e[3].(string),
			Len: e[4].(float64), Limit: e[5].(float64), Class: e[6].(string), Name: e[7].(string)}
		t.Out[ed.From] = append(t.Out[ed.From], ed)
	}
	return t, nil
}

func (s *Store) Cached() int {
	s.mu.Lock()
	defer s.mu.Unlock()
	return s.lru.Len()
}

// Dist is the great-circle distance in metres.
func Dist(a, b Pos) float64 {
	const r = 6371000.0
	la1, la2 := a.Lat*math.Pi/180, b.Lat*math.Pi/180
	dla, dln := la2-la1, (b.Lng-a.Lng)*math.Pi/180
	h := math.Sin(dla/2)*math.Sin(dla/2) + math.Cos(la1)*math.Cos(la2)*math.Sin(dln/2)*math.Sin(dln/2)
	return 2 * r * math.Asin(math.Sqrt(h))
}
