// router is the only thing clients talk to. It keeps the consistent-hash ring,
// sends each key to its owners, and moves data when nodes join or leave.
package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"slices"
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol1/ch05-consistent-hashing/server/internal/ring"
	"github.com/khoachung89/systemdesignexploration/vol1/ch05-consistent-hashing/server/internal/sim"
	"github.com/khoachung89/systemdesignexploration/vol1/ch05-consistent-hashing/server/internal/store"
)

func main() {
	vnodes := envInt("VNODES", 100)
	replicas := envInt("REPLICAS", 2)
	c := NewCluster(vnodes, replicas, env("AUTO_EVICT", "true") == "true")

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	members, err := parseNodes(os.Getenv("NODES"))
	fatal(err)
	spares, err := parseNodes(os.Getenv("SPARE_NODES"))
	fatal(err)
	for _, n := range spares {
		c.Know(n)
	}
	for _, n := range members {
		if _, err := c.Join(ctx, n.Name, n.URL, n.Weight, "startup"); err != nil {
			fatal(err)
		}
	}
	go c.HealthLoop(ctx, envDuration("HEALTH_INTERVAL", 2*time.Second))
	if svc := os.Getenv("DISCOVER_SERVICE"); svc != "" {
		c.mode = "discovery"
		go c.DiscoverLoop(ctx, svc, envDuration("DISCOVER_INTERVAL", 5*time.Second))
	}
	if every := envDuration("REBALANCE_EVERY", 0); every > 0 {
		go func() {
			t := time.NewTicker(every)
			for range t.C {
				c.Rebalance(ctx, "periodic repair")
			}
		}()
	}

	srv := &http.Server{Addr: env("LISTEN", ":8080"), Handler: routes(c), ReadHeaderTimeout: 5 * time.Second}
	go func() {
		<-ctx.Done()
		sctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = srv.Shutdown(sctx)
	}()
	slog.Info("router listening", "addr", srv.Addr, "vnodes", vnodes, "replicas", replicas, "ring", c.Ring().Nodes())
	if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
		fatal(err)
	}
}

type lookup struct {
	Key    string   `json:"key"`
	Hash   string   `json:"hash"`
	Pos    float64  `json:"pos"`
	Owners []string `json:"owners"`
}

func lookupOf(r *ring.Ring, key string, replicas int) lookup {
	h := ring.Hash(key)
	return lookup{Key: key, Hash: fmt.Sprintf("%016x", h), Pos: ring.Position(h), Owners: r.Owners(key, replicas)}
}

func routes(c *Cluster) http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{"ok": true, "ring": c.Ring().Nodes()})
	})

	// Read: try the owners in ring order; the first live one that has the key answers.
	mux.HandleFunc("GET /api/kv/{key}", func(w http.ResponseWriter, r *http.Request) {
		key := r.PathValue("key")
		lk := lookupOf(c.Ring(), key, c.replicas)
		var tried []map[string]any
		for _, o := range lk.Owners {
			it, code, err := c.getItem(r.Context(), o, key)
			switch {
			case err != nil:
				tried = append(tried, map[string]any{"node": o, "error": err.Error()})
			case code == 200:
				writeJSON(w, 200, map[string]any{"lookup": lk, "value": string(it.Value), "version": it.Version,
					"served_by": o, "tried": tried})
				return
			default:
				tried = append(tried, map[string]any{"node": o, "status": code})
			}
		}
		writeJSON(w, 404, map[string]any{"lookup": lk, "error": "not found", "tried": tried})
	})

	// Write: send to every owner. The version (nanoseconds) lets nodes ignore stale copies.
	mux.HandleFunc("PUT /api/kv/{key}", func(w http.ResponseWriter, r *http.Request) {
		key := r.PathValue("key")
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			writeJSON(w, 400, map[string]any{"error": err.Error()})
			return
		}
		lk := lookupOf(c.Ring(), key, c.replicas)
		acks, errs := c.writeAll(r.Context(), lk.Owners, key, store.Item{Value: body, Version: time.Now().UnixNano()})
		code := 200
		if len(acks) == 0 {
			code = 503
		}
		writeJSON(w, code, map[string]any{"lookup": lk, "acks": acks, "errors": errs})
	})

	mux.HandleFunc("DELETE /api/kv/{key}", func(w http.ResponseWriter, r *http.Request) {
		key := r.PathValue("key")
		lk := lookupOf(c.Ring(), key, c.replicas)
		now := time.Now().UnixNano()
		var deleted []string
		for _, o := range lk.Owners {
			if c.deleteItem(r.Context(), o, key, now) == nil {
				deleted = append(deleted, o)
			}
		}
		writeJSON(w, 200, map[string]any{"lookup": lk, "deleted_on": deleted})
	})

	mux.HandleFunc("GET /api/lookup/{key}", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, lookupOf(c.Ring(), r.PathValue("key"), c.replicas))
	})

	// Seed: write N demo keys so there is something to move around.
	mux.HandleFunc("POST /api/seed", func(w http.ResponseWriter, r *http.Request) {
		n := min(max(atoi(r.URL.Query().Get("count"), 500), 1), 20000)
		prefix := r.URL.Query().Get("prefix")
		if prefix == "" {
			prefix = "user"
		}
		start := time.Now()
		var wg sync.WaitGroup
		sem := make(chan struct{}, 32)
		var mu sync.Mutex
		failed := 0
		for i := range n {
			wg.Go(func() {
				sem <- struct{}{}
				defer func() { <-sem }()
				key := fmt.Sprintf("%s:%05d", prefix, i)
				lk := lookupOf(c.Ring(), key, c.replicas)
				acks, _ := c.writeAll(r.Context(), lk.Owners, key,
					store.Item{Value: fmt.Appendf(nil, "giá trị %d", i), Version: time.Now().UnixNano()})
				if len(acks) == 0 {
					mu.Lock()
					failed++
					mu.Unlock()
				}
			})
		}
		wg.Wait()
		writeJSON(w, 200, map[string]any{"written": n - failed, "failed": failed, "ms": time.Since(start).Milliseconds()})
	})

	mux.HandleFunc("POST /api/clear", func(w http.ResponseWriter, r *http.Request) {
		cleared := []string{}
		for _, n := range c.Snapshot() {
			if !n.Up {
				continue
			}
			req, _ := http.NewRequestWithContext(r.Context(), http.MethodPost, n.URL+"/admin/clear", nil)
			if c.expectOK(req) == nil {
				cleared = append(cleared, n.Name)
			}
		}
		writeJSON(w, 200, map[string]any{"cleared": cleared})
	})

	// Ring: everything the UI needs to draw the circle and the node table.
	mux.HandleFunc("GET /api/ring", func(w http.ResponseWriter, r *http.Request) {
		rg := c.Ring()
		share := rg.Share()
		type nodeView struct {
			Node
			Keys  int     `json:"keys"`
			Share float64 `json:"share"`
		}
		nodes := c.Snapshot()
		views := make([]nodeView, len(nodes))
		var wg sync.WaitGroup
		for i, n := range nodes {
			views[i] = nodeView{Node: n, Keys: -1, Share: share[n.Name]}
			if !n.Up {
				continue
			}
			wg.Go(func() {
				var st struct {
					Keys int `json:"keys"`
				}
				if c.getJSON(r.Context(), n.Name, "/stats", &st) == nil {
					views[i].Keys = st.Keys
				}
			})
		}
		wg.Wait()
		type pointView struct {
			Pos  float64 `json:"pos"`
			Node string  `json:"node"`
		}
		pts := rg.Points()
		pv := make([]pointView, len(pts))
		for i, p := range pts {
			pv[i] = pointView{ring.Position(p.Hash), p.Node}
		}
		writeJSON(w, 200, map[string]any{
			"vnodes": rg.VNodes(), "replicas": c.replicas, "mode": c.mode, "nodes": views, "points": pv,
			"last_rebalance": c.LastRebalance(),
		})
	})

	// Keys: a sample of stored keys with where they sit and who holds them.
	mux.HandleFunc("GET /api/keys", func(w http.ResponseWriter, r *http.Request) {
		limit := min(max(atoi(r.URL.Query().Get("limit"), 300), 1), 5000)
		holders := map[string][]string{}
		var mu sync.Mutex
		var wg sync.WaitGroup
		for _, n := range c.Snapshot() {
			if !n.Up {
				continue
			}
			wg.Go(func() {
				kvs, err := c.listKeys(r.Context(), n.Name)
				if err != nil {
					return
				}
				mu.Lock()
				for _, kv := range kvs {
					holders[kv.Key] = append(holders[kv.Key], n.Name)
				}
				mu.Unlock()
			})
		}
		wg.Wait()
		names := make([]string, 0, len(holders))
		for k := range holders {
			names = append(names, k)
		}
		slices.Sort(names)
		total := len(names)
		names = names[:min(limit, total)]
		rg := c.Ring()
		out := make([]map[string]any, len(names))
		for i, k := range names {
			lk := lookupOf(rg, k, c.replicas)
			hs := holders[k]
			slices.Sort(hs)
			out[i] = map[string]any{"key": k, "pos": lk.Pos, "owners": lk.Owners, "holders": hs}
		}
		writeJSON(w, 200, map[string]any{"total": total, "keys": out})
	})

	mux.HandleFunc("POST /api/nodes", func(w http.ResponseWriter, r *http.Request) {
		var in struct {
			Name   string `json:"name"`
			URL    string `json:"url"`
			Weight int    `json:"weight"`
		}
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil || in.Name == "" {
			writeJSON(w, 400, map[string]any{"error": "body must be {\"name\": ..., \"url\"?: ..., \"weight\"?: ...}"})
			return
		}
		rep, err := c.Join(r.Context(), in.Name, in.URL, in.Weight, "added "+in.Name)
		if err != nil {
			writeJSON(w, 409, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, 200, rep)
	})

	mux.HandleFunc("DELETE /api/nodes/{name}", func(w http.ResponseWriter, r *http.Request) {
		name := r.PathValue("name")
		rep, err := c.Leave(r.Context(), name, "removed "+name)
		if err != nil {
			writeJSON(w, 409, map[string]any{"error": err.Error()})
			return
		}
		writeJSON(w, 200, rep)
	})

	mux.HandleFunc("POST /api/rebalance", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, c.Rebalance(r.Context(), "manual repair"))
	})

	mux.HandleFunc("GET /api/simulate", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		writeJSON(w, 200, sim.Run(sim.Params{
			Nodes: atoi(q.Get("nodes"), 4), VNodes: atoi(q.Get("vnodes"), 100), Keys: atoi(q.Get("keys"), 20000),
		}))
	})
	return logRequests(mux)
}

// writeAll sends one write to every owner at once and reports who acknowledged.
func (c *Cluster) writeAll(ctx context.Context, owners []string, key string, it store.Item) ([]string, map[string]string) {
	var mu sync.Mutex
	var wg sync.WaitGroup
	acks := []string{}
	errs := map[string]string{}
	for _, o := range owners {
		wg.Go(func() {
			err := c.putItem(ctx, o, key, it)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				errs[o] = err.Error()
			} else {
				acks = append(acks, o)
			}
		})
	}
	wg.Wait()
	slices.Sort(acks)
	return acks, errs
}

func logRequests(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		start := time.Now()
		h.ServeHTTP(w, r)
		if r.URL.Path != "/healthz" {
			slog.Debug("request", "method", r.Method, "path", r.URL.Path, "ms", time.Since(start).Milliseconds())
		}
	})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func envInt(k string, def int) int { return atoi(os.Getenv(k), def) }

func envDuration(k string, def time.Duration) time.Duration {
	if d, err := time.ParseDuration(os.Getenv(k)); err == nil {
		return d
	}
	return def
}

func atoi(s string, def int) int {
	if n, err := strconv.Atoi(s); err == nil {
		return n
	}
	return def
}

func fatal(err error) {
	if err != nil {
		slog.Error("fatal", "err", err)
		os.Exit(1)
	}
}
