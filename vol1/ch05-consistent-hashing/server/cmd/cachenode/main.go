// cachenode is one storage node: an in-memory key-value map behind a tiny HTTP API.
// It knows nothing about the ring; the router decides which node gets which key.
package main

import (
	"encoding/json"
	"io"
	"log/slog"
	"net/http"
	"os"
	"strconv"
	"sync/atomic"

	"github.com/khoachung89/systemdesignexploration/vol1/ch05-consistent-hashing/server/internal/store"
)

type counters struct{ gets, hits, puts, stale, deletes atomic.Int64 }

func main() {
	name := env("NAME", hostname())
	addr := env("LISTEN", ":8081")
	db := store.New()
	var c counters

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{"ok": true, "name": name})
	})
	mux.HandleFunc("GET /kv/{key}", func(w http.ResponseWriter, r *http.Request) {
		c.gets.Add(1)
		it, ok := db.Get(r.PathValue("key"))
		if !ok {
			writeJSON(w, 404, map[string]any{"error": "not found", "node": name})
			return
		}
		c.hits.Add(1)
		writeJSON(w, 200, map[string]any{"value": string(it.Value), "version": it.Version, "node": name})
	})
	mux.HandleFunc("PUT /kv/{key}", func(w http.ResponseWriter, r *http.Request) {
		v, err := strconv.ParseInt(r.URL.Query().Get("version"), 10, 64)
		if err != nil || v <= 0 {
			writeJSON(w, 400, map[string]any{"error": "version query parameter is required"})
			return
		}
		body, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
		if err != nil {
			writeJSON(w, 400, map[string]any{"error": err.Error()})
			return
		}
		c.puts.Add(1)
		applied := db.Put(r.PathValue("key"), store.Item{Value: body, Version: v})
		if !applied {
			c.stale.Add(1)
		}
		writeJSON(w, 200, map[string]any{"applied": applied, "node": name})
	})
	mux.HandleFunc("DELETE /kv/{key}", func(w http.ResponseWriter, r *http.Request) {
		v, _ := strconv.ParseInt(r.URL.Query().Get("version"), 10, 64)
		c.deletes.Add(1)
		writeJSON(w, 200, map[string]any{"deleted": db.Delete(r.PathValue("key"), v), "node": name})
	})
	// The router lists keys to rebalance after the ring changes.
	mux.HandleFunc("GET /keys", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, db.Keys())
	})
	mux.HandleFunc("GET /stats", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{
			"node": name, "keys": db.Len(),
			"gets": c.gets.Load(), "hits": c.hits.Load(), "puts": c.puts.Load(),
			"stale_writes": c.stale.Load(), "deletes": c.deletes.Load(),
		})
	})
	mux.HandleFunc("POST /admin/clear", func(w http.ResponseWriter, _ *http.Request) {
		db.Clear()
		writeJSON(w, 200, map[string]any{"cleared": true})
	})

	slog.Info("cache node listening", "name", name, "addr", addr)
	if err := http.ListenAndServe(addr, mux); err != nil {
		slog.Error("server stopped", "err", err)
		os.Exit(1)
	}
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

func hostname() string {
	h, _ := os.Hostname()
	return h
}
