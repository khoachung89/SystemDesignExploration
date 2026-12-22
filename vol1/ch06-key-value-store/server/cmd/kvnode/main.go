// kvnode is one node of a Dynamo-style key-value store. Every node can coordinate
// a request (no leader), stores its share of keys in an LSM engine, and keeps the
// cluster consistent with quorums, vector clocks, read repair, hinted handoff,
// Merkle-tree anti-entropy and gossip-based failure detection.
package main

import (
	"context"
	"encoding/json"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"slices"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/merkle"
	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/ring"
	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/storage"
	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/vclock"
)

func main() {
	name := env("NAME", "node-1")
	urls, names, err := parseSeeds(os.Getenv("SEEDS"))
	fatal(err)
	if _, ok := urls[name]; !ok {
		fatal(errString("NAME " + name + " is not in SEEDS"))
	}
	engine, err := storage.Open(env("DATA_DIR", "/data"), envInt("FLUSH_EVERY", 200), envInt("COMPACT_AT", 4))
	fatal(err)

	node := &Node{name: name, members: map[string]*Member{}, failAfter: envDuration("FAIL_AFTER", 4*time.Second),
		blocked: map[string]bool{}, client: &http.Client{Timeout: 2 * time.Second}, events: &EventLog{}}
	for _, n := range names {
		node.members[n] = &Member{Name: n, URL: urls[n], SeenAt: time.Now().Add(-time.Hour)}
	}
	node.members[name].SeenAt = time.Now()
	s := &Store{Node: node, ring: ring.New(64, names...), engine: engine, n: envInt("N", 3), hints: NewHints()}
	defR, defW := envInt("R", 2), envInt("W", 2)

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	go s.GossipLoop(ctx, envDuration("GOSSIP_EVERY", time.Second))
	go s.HandoffLoop(ctx, 2*time.Second)
	go s.AntiEntropyLoop(ctx, envDuration("ANTI_ENTROPY_EVERY", 15*time.Second))

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{"ok": true, "name": name})
	})

	// ---- client API: any node can coordinate ----
	mux.HandleFunc("GET /kv/{key}", func(w http.ResponseWriter, r *http.Request) {
		res := s.Get(r.Context(), r.PathValue("key"), quorum(r, "r", defR, s.n))
		code := 200
		switch {
		case !res.OK:
			code = 503
		case !res.Found:
			code = 404
		}
		writeJSON(w, code, res)
	})
	write := func(deleted bool) http.HandlerFunc {
		return func(w http.ResponseWriter, r *http.Request) {
			var in struct {
				Value   string       `json:"value"`
				Context vclock.Clock `json:"context"`
			}
			if err := json.NewDecoder(r.Body).Decode(&in); err != nil && !deleted {
				writeJSON(w, 400, map[string]any{"error": `body must be {"value": "...", "context": {...}}`})
				return
			}
			res := s.Put(r.Context(), r.PathValue("key"), in.Value, in.Context, deleted, quorum(r, "w", defW, s.n))
			code := 200
			if !res.OK {
				code = 503
			}
			writeJSON(w, code, res)
		}
	}
	mux.HandleFunc("PUT /kv/{key}", write(false))
	mux.HandleFunc("DELETE /kv/{key}", write(true))

	// ---- replica-to-replica ----
	mux.HandleFunc("POST /internal/put", func(w http.ResponseWriter, r *http.Request) {
		var in putReq
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeJSON(w, 400, map[string]any{"error": err.Error()})
			return
		}
		vs, err := s.storeLocal(in)
		if err != nil {
			writeJSON(w, 500, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, 200, vs)
	})
	mux.HandleFunc("POST /internal/putmany", func(w http.ResponseWriter, r *http.Request) {
		var in []putReq
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeJSON(w, 400, map[string]any{"error": err.Error()})
			return
		}
		for _, p := range in {
			if _, err := s.engine.Merge(p.Key, p.Versions); err != nil {
				writeJSON(w, 500, map[string]any{"error": err.Error()})
				return
			}
		}
		writeJSON(w, 200, map[string]any{"stored": len(in)})
	})
	mux.HandleFunc("GET /internal/get", func(w http.ResponseWriter, r *http.Request) {
		vs, err := s.readLocal(r.URL.Query().Get("key"))
		if err != nil {
			writeJSON(w, 500, map[string]any{"error": err.Error()})
			return
		}
		if vs == nil {
			vs = []storage.Version{}
		}
		writeJSON(w, 200, vs)
	})
	mux.HandleFunc("POST /internal/gossip", func(w http.ResponseWriter, r *http.Request) {
		var in []Member
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeJSON(w, 400, map[string]any{"error": err.Error()})
			return
		}
		s.mergeTable(in)
		writeJSON(w, 200, s.table())
	})
	mux.HandleFunc("GET /internal/merkle", func(w http.ResponseWriter, r *http.Request) {
		d, _ := s.sharedDigests(r.URL.Query().Get("peer"))
		writeJSON(w, 200, merkle.Build(d))
	})
	mux.HandleFunc("GET /internal/buckets", func(w http.ResponseWriter, r *http.Request) {
		want := map[int]bool{}
		for b := range strings.SplitSeq(r.URL.Query().Get("b"), ",") {
			if i, err := strconv.Atoi(b); err == nil {
				want[i] = true
			}
		}
		_, data := s.sharedDigests(r.URL.Query().Get("peer"))
		out := map[string][]storage.Version{}
		for k, vs := range data {
			if want[merkle.Bucket(k)] {
				out[k] = vs
			}
		}
		writeJSON(w, 200, out)
	})

	// ---- admin and demo controls ----
	mux.HandleFunc("GET /admin/status", func(w http.ResponseWriter, _ *http.Request) {
		s.mu.RLock()
		blocked := []string{}
		for p, b := range s.blocked {
			if b {
				blocked = append(blocked, p)
			}
		}
		down := s.down
		s.mu.RUnlock()
		slices.Sort(blocked)
		writeJSON(w, 200, map[string]any{
			"name": name, "down": down, "blocked": blocked, "members": s.View(),
			"storage": s.engine.Stats(), "keys": len(s.engine.Keys()), "hints": s.hints.Counts(),
			"quorum": map[string]int{"n": s.n, "r": defR, "w": defW},
		})
	})
	mux.HandleFunc("GET /admin/events", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, s.events.List())
	})
	mux.HandleFunc("GET /admin/keys", func(w http.ResponseWriter, _ *http.Request) {
		type kv struct {
			Key      string    `json:"key"`
			Siblings []Sibling `json:"versions"`
		}
		out := []kv{}
		for _, k := range s.engine.Keys() {
			vs, _ := s.engine.Get(k)
			item := kv{Key: k}
			for _, v := range vs {
				item.Siblings = append(item.Siblings, Sibling{v.Value, v.Clock, v.Clock.String(), v.Deleted, v.TS})
			}
			out = append(out, item)
		}
		writeJSON(w, 200, out)
	})
	mux.HandleFunc("GET /admin/owners", func(w http.ResponseWriter, r *http.Request) {
		intended, targets := s.targets(r.URL.Query().Get("key"))
		writeJSON(w, 200, map[string]any{"intended": intended, "targets": targets})
	})
	mux.HandleFunc("POST /admin/down", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Down bool `json:"down"`
		}
		_ = json.NewDecoder(r.Body).Decode(&in)
		s.mu.Lock()
		s.down = in.Down
		s.mu.Unlock()
		s.events.Add("admin", "%s simulated crash: %v", name, in.Down)
		writeJSON(w, 200, map[string]any{"down": in.Down})
	})
	mux.HandleFunc("POST /admin/block", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Peers   []string `json:"peers"`
			Blocked bool     `json:"blocked"`
		}
		_ = json.NewDecoder(r.Body).Decode(&in)
		s.mu.Lock()
		for _, p := range in.Peers {
			s.blocked[p] = in.Blocked
		}
		s.mu.Unlock()
		writeJSON(w, 200, map[string]any{"peers": in.Peers, "blocked": in.Blocked})
	})
	mux.HandleFunc("POST /admin/flush", func(w http.ResponseWriter, _ *http.Request) {
		writeErr(w, s.engine.Flush(), s.engine.Stats())
	})
	mux.HandleFunc("POST /admin/compact", func(w http.ResponseWriter, _ *http.Request) {
		writeErr(w, s.engine.Compact(), s.engine.Stats())
	})
	mux.HandleFunc("POST /admin/wipe", func(w http.ResponseWriter, _ *http.Request) {
		for _, m := range s.View() {
			s.hints.Take(m.Name)
		}
		writeErr(w, s.engine.Wipe(), s.engine.Stats())
	})
	mux.HandleFunc("POST /admin/anti-entropy", func(w http.ResponseWriter, r *http.Request) {
		var reps []AEReport
		for _, m := range s.View() {
			if m.Name != name && m.Alive {
				reps = append(reps, s.SyncWith(r.Context(), m.Name))
			}
		}
		writeJSON(w, 200, reps)
	})

	srv := &http.Server{Addr: env("LISTEN", ":7000"), Handler: s.guard(mux), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		<-ctx.Done()
		c, cancel := context.WithTimeout(context.Background(), 3*time.Second)
		defer cancel()
		_ = srv.Shutdown(c)
	}()
	slog.Info("kv node listening", "name", name, "addr", srv.Addr, "peers", names, "n", s.n, "r", defR, "w", defW)
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		fatal(err)
	}
}

// guard makes a "crashed" node refuse everything but /admin and /healthz, and drops
// internal calls from peers on the other side of a simulated partition.
func (s *Store) guard(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p := r.URL.Path
		if !strings.HasPrefix(p, "/admin") && p != "/healthz" {
			if s.isDown() {
				writeJSON(w, 503, map[string]any{"error": errDown.Error()})
				return
			}
			if from := r.Header.Get("X-From"); from != "" {
				s.mu.RLock()
				b := s.blocked[from]
				s.mu.RUnlock()
				if b {
					writeJSON(w, 503, map[string]any{"error": errBlocked.Error()})
					return
				}
			}
		}
		h.ServeHTTP(w, r)
	})
}

func quorum(r *http.Request, name string, def, n int) int {
	v, err := strconv.Atoi(r.URL.Query().Get(name))
	if err != nil {
		v = def
	}
	return min(max(v, 1), n)
}

func writeErr(w http.ResponseWriter, err error, ok any) {
	if err != nil {
		writeJSON(w, 500, map[string]any{"error": err.Error()})
		return
	}
	writeJSON(w, 200, ok)
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

type errString string

func (e errString) Error() string { return string(e) }

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func envInt(k string, def int) int {
	if v, err := strconv.Atoi(os.Getenv(k)); err == nil {
		return v
	}
	return def
}

func envDuration(k string, def time.Duration) time.Duration {
	if d, err := time.ParseDuration(os.Getenv(k)); err == nil {
		return d
	}
	return def
}

func fatal(err error) {
	if err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}
