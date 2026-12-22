// Route service: GET /v1/route?from=lat,lng&to=lat,lng&traffic=1
package main

import (
	"encoding/json"
	"errors"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch03/router/internal/graph"
	"github.com/khoachung89/systemdesignexploration/vol2/ch03/router/internal/resp"
)

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func parsePoint(s string) (graph.Pos, bool) {
	parts := strings.Split(s, ",")
	if len(parts) != 2 {
		return graph.Pos{}, false
	}
	lat, e1 := strconv.ParseFloat(parts[0], 64)
	lng, e2 := strconv.ParseFloat(parts[1], 64)
	if e1 != nil || e2 != nil || lat < -90 || lat > 90 || lng < -180 || lng > 180 {
		return graph.Pos{}, false
	}
	return graph.Pos{Lat: lat, Lng: lng}, true
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func main() {
	capacity, _ := strconv.Atoi(env("TILE_CACHE", "40"))
	store := graph.NewStore(env("TILES_URL", "http://localhost:8090/routing"), capacity)
	if err := store.LoadManifest(); err != nil {
		log.Fatal(err)
	}
	live := graph.NewLive(resp.New(env("REDIS_URL", "redis://localhost:6379/0")), 5*time.Second, 5*time.Minute)
	host, _ := os.Hostname()
	var routes, failures atomic.Int64

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("GET /v1/route", func(w http.ResponseWriter, r *http.Request) {
		from, ok1 := parsePoint(r.URL.Query().Get("from"))
		to, ok2 := parsePoint(r.URL.Query().Get("to"))
		if !ok1 || !ok2 {
			writeJSON(w, 400, map[string]string{"error": "from and to must be lat,lng"})
			return
		}
		var speeds graph.Speeds
		if r.URL.Query().Get("traffic") != "0" {
			speeds = live.Speed
		}
		rt, err := store.Route(from, to, speeds)
		if err != nil {
			failures.Add(1)
			code := 500
			if errors.Is(err, graph.ErrNoRoad) || errors.Is(err, graph.ErrNoRoute) {
				code = 404
			}
			writeJSON(w, code, map[string]string{"error": err.Error()})
			return
		}
		routes.Add(1)
		w.Header().Set("X-Router", host)
		writeJSON(w, 200, rt)
	})
	// POST /v1/eta {"edges": [...]}: how long does this path take right now?
	mux.HandleFunc("POST /v1/eta", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Edges []string `json:"edges"`
		}
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 1<<20)).Decode(&body); err != nil || len(body.Edges) == 0 {
			writeJSON(w, 400, map[string]string{"error": "send {\"edges\": [...]} from a route"})
			return
		}
		sec, err := store.Price(body.Edges, live.Speed)
		if err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]float64{"duration_s": sec})
	})
	mux.HandleFunc("GET /v1/stats", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, 200, map[string]any{
			"router": host, "routes": routes.Load(), "failures": failures.Load(),
			"tiles_in_memory": store.Cached(), "tile_capacity": capacity, "tiles_total": len(store.Manifest.Tiles),
			"tile_fetches": store.Loads.Load(), "tile_hits": store.Hits.Load(), "tiles_evicted": store.Evicted.Load(),
		})
	})
	mux.HandleFunc("GET /v1/manifest", func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Cache-Control", "public, max-age=300")
		writeJSON(w, 200, map[string]any{"bbox": store.Manifest.BBox, "tiles": len(store.Manifest.Tiles),
			"nodes": store.Manifest.Nodes, "edges": store.Manifest.Edges, "tile_deg": store.Manifest.TileDeg})
	})
	addr := env("LISTEN", ":8080")
	log.Printf("router on %s, %d routing tiles available, keeping up to %d in memory", addr, len(store.Manifest.Tiles), capacity)
	log.Fatal(http.ListenAndServe(addr, mux))
}
