package main

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"slices"
	"sync"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/ring"
	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/storage"
	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/vclock"
)

// Target is a node a request goes to. HintFor is set when the node stands in
// for a preference-list owner that looks down (sloppy quorum): it keeps the data
// as a hint and hands it over once that owner is back.
type Target struct {
	Node    string `json:"node"`
	HintFor string `json:"hint_for,omitempty"`
}

type Store struct {
	*Node
	ring   *ring.Ring
	engine *storage.Engine
	n      int
	hints  *Hints
}

// targets picks the N nodes for a key: the first N live nodes walking clockwise.
// Each stand-in is paired with an owner it replaces.
func (s *Store) targets(key string) (intended []string, out []Target) {
	walk := s.ring.Walk(key)
	intended = walk[:min(s.n, len(walk))]
	var missing []string
	for _, o := range intended {
		if !s.alive(o) {
			missing = append(missing, o)
		}
	}
	for _, node := range walk {
		if len(out) == s.n {
			break
		}
		if !s.alive(node) {
			continue
		}
		t := Target{Node: node}
		if !slices.Contains(intended, node) && len(missing) > 0 {
			t.HintFor, missing = missing[0], missing[1:]
		}
		out = append(out, t)
	}
	return intended, out
}

type putReq struct {
	Key      string            `json:"key"`
	Versions []storage.Version `json:"versions"`
	HintFor  string            `json:"hint_for,omitempty"`
}

// storeLocal applies a replica write on this node.
func (s *Store) storeLocal(r putReq) ([]storage.Version, error) {
	if r.HintFor != "" && r.HintFor != s.name {
		s.hints.Add(r.HintFor, r.Key, r.Versions)
		return r.Versions, nil
	}
	return s.engine.Merge(r.Key, r.Versions)
}

// readLocal returns what this node has for a key, including hinted copies it keeps for others.
func (s *Store) readLocal(key string) ([]storage.Version, error) {
	vs, err := s.engine.Get(key)
	if err != nil {
		return nil, err
	}
	return storage.Reconcile(vs, s.hints.Get(key)), nil
}

type replicaResult struct {
	target   Target
	versions []storage.Version
	err      error
	ms       int64
}

func (s *Store) send(ctx context.Context, t Target, req putReq) replicaResult {
	start := time.Now()
	req.HintFor = t.HintFor
	var res replicaResult
	res.target = t
	if t.Node == s.name {
		res.versions, res.err = s.storeLocal(req)
	} else {
		res.err = s.call(ctx, t.Node, "POST", "/internal/put", req, &res.versions)
	}
	res.ms = time.Since(start).Milliseconds()
	return res
}

func (s *Store) fetch(ctx context.Context, t Target, key string) replicaResult {
	start := time.Now()
	res := replicaResult{target: t}
	if t.Node == s.name {
		res.versions, res.err = s.readLocal(key)
	} else {
		res.err = s.call(ctx, t.Node, "GET", "/internal/get?key="+urlq(key), nil, &res.versions)
	}
	res.ms = time.Since(start).Milliseconds()
	return res
}

type ReplicaReport struct {
	Node    string `json:"node"`
	HintFor string `json:"hint_for,omitempty"`
	OK      bool   `json:"ok"`
	Error   string `json:"error,omitempty"`
	Ms      int64  `json:"ms"`
}

func report(r replicaResult) ReplicaReport {
	rep := ReplicaReport{Node: r.target.Node, HintFor: r.target.HintFor, OK: r.err == nil, Ms: r.ms}
	if r.err != nil {
		rep.Error = r.err.Error()
	}
	return rep
}

type WriteResult struct {
	Key         string          `json:"key"`
	Clock       vclock.Clock    `json:"clock"`
	Intended    []string        `json:"intended"`
	W           int             `json:"w"`
	Acks        int             `json:"acks"`
	OK          bool            `json:"ok"`
	Replicas    []ReplicaReport `json:"replicas"`
	Coordinator string          `json:"coordinator"`
}

// Put coordinates a write. The new clock descends from the context the client
// read (so the write replaces what it saw) plus one tick for this coordinator.
// It answers once W replicas acknowledge; the rest finish in the background.
func (s *Store) Put(ctx context.Context, key, value string, ctxClock vclock.Clock, deleted bool, w int) WriteResult {
	v := storage.Version{Value: value, Clock: ctxClock.Increment(s.name), Deleted: deleted, TS: time.Now().UnixMilli()}
	intended, targets := s.targets(key)
	res := WriteResult{Key: key, Clock: v.Clock, Intended: intended, W: w, Coordinator: s.name}
	results := make(chan replicaResult, len(targets))
	bg := context.WithoutCancel(ctx)
	for _, t := range targets {
		go func() {
			c, cancel := context.WithTimeout(bg, 2*time.Second)
			defer cancel()
			results <- s.send(c, t, putReq{Key: key, Versions: []storage.Version{v}})
		}()
	}
	for range targets {
		r := <-results
		res.Replicas = append(res.Replicas, report(r))
		if r.err == nil {
			res.Acks++
		}
		if res.Acks >= w {
			break
		}
	}
	res.OK = res.Acks >= w
	return res
}

type Sibling struct {
	Value   string       `json:"value"`
	Clock   vclock.Clock `json:"clock"`
	ClockS  string       `json:"clock_text"`
	Deleted bool         `json:"deleted,omitempty"`
	TS      int64        `json:"ts"`
}

type ReadResult struct {
	Key         string          `json:"key"`
	Found       bool            `json:"found"`
	Siblings    []Sibling       `json:"siblings"` // more than one = conflict to resolve
	Context     vclock.Clock    `json:"context"`  // send back with the next write
	Intended    []string        `json:"intended"`
	R           int             `json:"r"`
	OK          bool            `json:"ok"`
	Replicas    []ReplicaReport `json:"replicas"`
	Coordinator string          `json:"coordinator"`
}

// Get asks the N targets, answers after R replies, and keeps listening in the
// background so it can push the merged result to replicas that were behind (read repair).
func (s *Store) Get(ctx context.Context, key string, r int) ReadResult {
	intended, targets := s.targets(key)
	res := ReadResult{Key: key, Intended: intended, R: r, Coordinator: s.name}
	results := make(chan replicaResult, len(targets))
	bg := context.WithoutCancel(ctx)
	for _, t := range targets {
		go func() {
			c, cancel := context.WithTimeout(bg, 2*time.Second)
			defer cancel()
			results <- s.fetch(c, t, key)
		}()
	}
	var got []replicaResult
	ok := 0
	for range targets {
		x := <-results
		got = append(got, x)
		res.Replicas = append(res.Replicas, report(x))
		if x.err == nil {
			ok++
		}
		if ok >= r {
			break
		}
	}
	res.OK = ok >= r
	var sets [][]storage.Version
	for _, g := range got {
		if g.err == nil {
			sets = append(sets, g.versions)
		}
	}
	merged := storage.Reconcile(sets...)
	clocks := []vclock.Clock{}
	for _, v := range merged {
		clocks = append(clocks, v.Clock)
		if !v.Deleted {
			res.Siblings = append(res.Siblings, Sibling{v.Value, v.Clock, v.Clock.String(), false, v.TS})
		}
	}
	res.Context = vclock.Merge(clocks...)
	res.Found = len(res.Siblings) > 0
	remaining := len(targets) - len(got)
	go s.readRepair(key, got, results, remaining)
	return res
}

func (s *Store) readRepair(key string, got []replicaResult, more chan replicaResult, remaining int) {
	for range remaining {
		got = append(got, <-more)
	}
	var sets [][]storage.Version
	for _, g := range got {
		if g.err == nil {
			sets = append(sets, g.versions)
		}
	}
	merged := storage.Reconcile(sets...)
	if len(merged) == 0 {
		return
	}
	want := digest(merged)
	for _, g := range got {
		if g.err != nil || digest(storage.Reconcile(g.versions)) == want {
			continue
		}
		ctx, cancel := context.WithTimeout(context.Background(), 2*time.Second)
		r := s.send(ctx, g.target, putReq{Key: key, Versions: merged})
		cancel()
		if r.err == nil {
			s.events.Add("read-repair", "read repair: %s was behind on %q, sent it the merged versions", g.target.Node, key)
		}
	}
}

// digest is an order-independent fingerprint of a version set.
func digest(vs []storage.Version) string {
	lines := make([]string, len(vs))
	for i, v := range vs {
		b, _ := json.Marshal(v)
		lines[i] = string(b)
	}
	slices.Sort(lines)
	h := sha256.New()
	for _, l := range lines {
		h.Write([]byte(l))
	}
	return hex.EncodeToString(h.Sum(nil))[:16]
}

// ---- hinted handoff ----

type Hints struct {
	mu   sync.Mutex
	data map[string]map[string][]storage.Version // intended owner -> key -> versions
}

func NewHints() *Hints { return &Hints{data: map[string]map[string][]storage.Version{}} }

func (h *Hints) Add(owner, key string, vs []storage.Version) {
	h.mu.Lock()
	defer h.mu.Unlock()
	if h.data[owner] == nil {
		h.data[owner] = map[string][]storage.Version{}
	}
	h.data[owner][key] = storage.Reconcile(h.data[owner][key], vs)
}

func (h *Hints) Get(key string) []storage.Version {
	h.mu.Lock()
	defer h.mu.Unlock()
	var out []storage.Version
	for _, m := range h.data {
		out = storage.Reconcile(out, m[key])
	}
	return out
}

func (h *Hints) Take(owner string) map[string][]storage.Version {
	h.mu.Lock()
	defer h.mu.Unlock()
	m := h.data[owner]
	delete(h.data, owner)
	return m
}

func (h *Hints) Counts() map[string]int {
	h.mu.Lock()
	defer h.mu.Unlock()
	out := map[string]int{}
	for o, m := range h.data {
		out[o] = len(m)
	}
	return out
}

// HandoffLoop delivers hints to their owners once gossip says they are alive again.
func (s *Store) HandoffLoop(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		for owner, n := range s.hints.Counts() {
			if n == 0 || !s.alive(owner) {
				continue
			}
			batch := s.hints.Take(owner)
			var reqs []putReq
			for k, vs := range batch {
				reqs = append(reqs, putReq{Key: k, Versions: vs})
			}
			c, cancel := context.WithTimeout(ctx, 5*time.Second)
			err := s.call(c, owner, "POST", "/internal/putmany", reqs, nil)
			cancel()
			if err != nil {
				for k, vs := range batch { // put them back and retry later
					s.hints.Add(owner, k, vs)
				}
				continue
			}
			s.events.Add("handoff", "hinted handoff: gave %d key(s) back to %s", len(batch), owner)
		}
	}
}

func urlq(s string) string {
	b := []byte{}
	for _, c := range []byte(s) {
		if c >= 'a' && c <= 'z' || c >= 'A' && c <= 'Z' || c >= '0' && c <= '9' || c == '-' || c == '_' || c == '.' || c == ':' {
			b = append(b, c)
		} else {
			b = append(b, []byte(fmt.Sprintf("%%%02X", c))...)
		}
	}
	return string(b)
}
