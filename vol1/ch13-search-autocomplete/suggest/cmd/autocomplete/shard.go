package main

import (
	"encoding/json"
	"log"
	"net/http"
	"strconv"
	"sync/atomic"
	"time"

	"sd/ch13/suggest/internal/trie"
)

// runShard serves completions for one slice of the key space from an
// in-memory trie, and swaps in a new trie whenever the builder publishes a
// new snapshot version.
func runShard(listen, snapshotURL string, index, k int, poll time.Duration) {
	var cur trie.Holder
	var lookups, builds atomic.Int64
	var lastBuildMs atomic.Int64

	refresh := func() {
		meta, err := fetchMeta(snapshotURL)
		if err != nil {
			log.Printf("shard %d: snapshot meta: %v", index, err)
			return
		}
		if t := cur.Load(); t != nil && t.Version >= meta.Version {
			return
		}
		snap, err := fetchShard(snapshotURL, meta.Version, index)
		if err != nil {
			log.Printf("shard %d: snapshot %d: %v", index, meta.Version, err)
			return
		}
		start := time.Now()
		t := trie.Build(snap.Entries, k, snap.Version)
		cur.Store(t) // readers switch to the new tree in one step; nobody waits
		builds.Add(1)
		lastBuildMs.Store(time.Since(start).Milliseconds())
		log.Printf("shard %d: version %d, %d queries, %d nodes, built in %v", index, t.Version, t.Size, t.Nodes, time.Since(start))
	}
	refresh()
	go func() {
		for range time.Tick(poll) {
			refresh()
		}
	}()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if cur.Load() == nil {
			http.Error(w, "no snapshot yet", http.StatusServiceUnavailable)
			return
		}
		w.Write([]byte("ok"))
	})
	mux.HandleFunc("GET /suggest", func(w http.ResponseWriter, r *http.Request) {
		t := cur.Load()
		if t == nil {
			http.Error(w, "no snapshot yet", http.StatusServiceUnavailable)
			return
		}
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if limit <= 0 || limit > k {
			limit = k
		}
		start := time.Now()
		items, steps := t.Lookup(r.URL.Query().Get("q"), limit)
		lookups.Add(1)
		writeJSON(w, map[string]any{
			"items": items, "version": t.Version, "shard": index, "steps": steps,
			"took_us": time.Since(start).Microseconds(),
		})
	})
	mux.HandleFunc("GET /stats", func(w http.ResponseWriter, r *http.Request) {
		out := map[string]any{"shard": index, "lookups": lookups.Load(), "builds": builds.Load(), "last_build_ms": lastBuildMs.Load()}
		if t := cur.Load(); t != nil {
			out["version"], out["queries"], out["nodes"] = t.Version, t.Size, t.Nodes
		}
		writeJSON(w, out)
	})
	log.Printf("shard %d listening on %s", index, listen)
	log.Fatal(http.ListenAndServe(listen, mux))
}

func writeJSON(w http.ResponseWriter, v any) {
	w.Header().Set("content-type", "application/json")
	json.NewEncoder(w).Encode(v)
}
