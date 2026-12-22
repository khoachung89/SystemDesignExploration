package main

import (
	"fmt"
	"io"
	"log"
	"net/http"
	"net/url"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

// runGateway is the entry point for /api/suggest: it folds the prefix, picks
// the shard that owns it, keeps a short-lived cache of answers, and tells
// browsers they may cache too.
func runGateway(listen, snapshotURL string, shards []string, cacheTTL time.Duration, cacheSize int) {
	var meta atomic.Pointer[Meta]
	cache := newLRU(cacheSize, cacheTTL)
	var hits, misses atomic.Int64
	var mu sync.Mutex
	perShard := make([]int64, len(shards))

	refresh := func() {
		m, err := fetchMeta(snapshotURL)
		if err != nil {
			log.Printf("gateway: snapshot meta: %v", err)
			return
		}
		if old := meta.Load(); old == nil || old.Version != m.Version {
			if len(m.Starts) != len(shards) {
				log.Printf("gateway: snapshot has %d shards but %d are configured", len(m.Starts), len(shards))
			}
			meta.Store(m)
		}
	}
	refresh()
	go func() {
		for range time.Tick(2 * time.Second) {
			refresh()
		}
	}()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) {
		if meta.Load() == nil {
			http.Error(w, "no shard map yet", http.StatusServiceUnavailable)
			return
		}
		w.Write([]byte("ok"))
	})
	mux.HandleFunc("GET /api/suggest", func(w http.ResponseWriter, r *http.Request) {
		m := meta.Load()
		if m == nil {
			http.Error(w, "no shard map yet", http.StatusServiceUnavailable)
			return
		}
		q := r.URL.Query().Get("q")
		limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
		if limit <= 0 {
			limit = 10
		}
		key := keyOf(q)
		w.Header().Set("content-type", "application/json")
		if key == "" {
			w.Write([]byte(`{"items":[]}`))
			return
		}
		// Browsers may reuse this answer for a short while: typing "ja",
		// deleting a letter and typing it again costs no request at all.
		w.Header().Set("cache-control", fmt.Sprintf("public, max-age=%d", int(cacheTTL.Seconds())))
		ck := fmt.Sprintf("%d|%d|%s", m.Version, limit, key)
		if body, shard, ok := cache.get(ck); ok {
			hits.Add(1)
			w.Header().Set("x-cache", "HIT")
			w.Header().Set("x-shard", strconv.Itoa(shard))
			w.Write(body)
			return
		}
		misses.Add(1)
		shard := m.ShardFor(key)
		if shard >= len(shards) {
			shard = len(shards) - 1
		}
		mu.Lock()
		perShard[shard]++
		mu.Unlock()
		resp, err := client.Get(fmt.Sprintf("%s/suggest?q=%s&limit=%d", shards[shard], url.QueryEscape(q), limit))
		if err != nil {
			http.Error(w, "shard "+strconv.Itoa(shard)+" unavailable: "+err.Error(), http.StatusBadGateway)
			return
		}
		defer resp.Body.Close()
		body, _ := io.ReadAll(resp.Body)
		if resp.StatusCode == 200 {
			cache.put(ck, body, shard)
		}
		w.Header().Set("x-cache", "MISS")
		w.Header().Set("x-shard", strconv.Itoa(shard))
		w.WriteHeader(resp.StatusCode)
		w.Write(body)
	})
	mux.HandleFunc("GET /api/suggest/stats", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		ps := append([]int64(nil), perShard...)
		mu.Unlock()
		shardStats := make([]any, len(shards))
		for i, s := range shards {
			var st map[string]any
			if err := getJSON(s+"/stats", &st); err != nil {
				st = map[string]any{"shard": i, "error": err.Error()}
			}
			st["routed"] = ps[i]
			shardStats[i] = st
		}
		out := map[string]any{"cache_hits": hits.Load(), "cache_misses": misses.Load(), "cache_entries": cache.len(),
			"cache_ttl_s": cacheTTL.Seconds(), "shards": shardStats}
		if m := meta.Load(); m != nil {
			out["version"], out["starts"] = m.Version, m.Starts
		}
		writeJSON(w, out)
	})
	mux.HandleFunc("POST /api/suggest/cache/clear", func(w http.ResponseWriter, r *http.Request) {
		cache.clear()
		writeJSON(w, map[string]any{"ok": true})
	})
	log.Printf("gateway listening on %s, %d shards", listen, len(shards))
	log.Fatal(http.ListenAndServe(listen, mux))
}
