// Command tsdb serves the time-series store over HTTP.
package main

import (
	"encoding/json"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"syscall"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/labels"
	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/query"
	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/storage"
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func dur(k, def string) time.Duration {
	d, err := time.ParseDuration(env(k, def))
	if err != nil {
		log.Fatalf("%s: %v", k, err)
	}
	return d
}

type writeReq struct {
	Series []struct {
		Labels  map[string]string `json:"labels"`
		Type    string            `json:"type"`
		Samples [][2]float64      `json:"samples"` // [unix ms, value]
	} `json:"series"`
}

func main() {
	opts := storage.Options{
		BlockDuration:   dur("BLOCK_DURATION", "10m"),
		RawRetention:    dur("RAW_RETENTION", "2h"),
		RollupRetention: dur("ROLLUP_RETENTION", "168h"),
		RollupStep:      dur("ROLLUP_STEP", "1m"),
		MergeSpan:       dur("ROLLUP_MERGE_SPAN", "6h"),
		ChunkSamples:    120,
		FlushGrace:      dur("FLUSH_GRACE", "30s"),
	}
	db, err := storage.Open(env("DATA_DIR", "/data"), opts)
	if err != nil {
		log.Fatal(err)
	}
	st := db.Stats()
	log.Printf("opened: %d blocks, %d series, replayed %d WAL records", len(st.Blocks), st.KnownSeries, st.WALReplayed)
	eng := &query.Engine{DB: db, MaxSteps: 11000}

	go func() {
		for range time.Tick(time.Second) {
			if err := db.Sync(); err != nil {
				log.Printf("wal sync: %v", err)
			}
		}
	}()
	go func() {
		for range time.Tick(5 * time.Second) {
			db.Maintain(time.Now())
		}
	}()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })

	mux.HandleFunc("POST /write", func(w http.ResponseWriter, r *http.Request) {
		var req writeReq
		if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 32<<20)).Decode(&req); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		series := make([]storage.Series, 0, len(req.Series))
		total := 0
		for _, s := range req.Series {
			smp := make([]storage.Sample, len(s.Samples))
			for i, x := range s.Samples {
				smp[i] = storage.Sample{T: int64(x[0]), V: x[1]}
			}
			total += len(smp)
			series = append(series, storage.Series{Labels: labels.FromMap(s.Labels), Type: s.Type, Samples: smp})
		}
		n, err := db.Append(series)
		if err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		writeJSON(w, 200, map[string]int{"received": total, "accepted": n})
	})

	mux.HandleFunc("GET /api/query_range", func(w http.ResponseWriter, r *http.Request) {
		q := r.URL.Query()
		start, err1 := parseTime(q.Get("start"))
		end, err2 := parseTime(q.Get("end"))
		step, err3 := parseStep(q.Get("step"))
		if err1 != nil || err2 != nil || err3 != nil {
			writeJSON(w, 400, map[string]string{"error": "start, end (unix seconds) and step are required"})
			return
		}
		t0 := time.Now()
		rows, err := eng.Range(q.Get("query"), start, end, step)
		if err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]any{"result": rows, "took_ms": float64(time.Since(t0).Microseconds()) / 1000})
	})

	mux.HandleFunc("GET /api/query", func(w http.ResponseWriter, r *http.Request) {
		t := time.Now()
		if s := r.URL.Query().Get("time"); s != "" {
			var err error
			if t, err = parseTime(s); err != nil {
				writeJSON(w, 400, map[string]string{"error": "bad time"})
				return
			}
		}
		v, err := eng.Instant(r.URL.Query().Get("query"), t)
		if err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		type item struct {
			Metric map[string]string `json:"metric"`
			Value  float64           `json:"value"`
		}
		out := []item{}
		for _, p := range v {
			if p.V == p.V { // skip NaN
				out = append(out, item{p.Labels.Map(), p.V})
			}
		}
		writeJSON(w, 200, map[string]any{"result": out, "time": float64(t.UnixMilli()) / 1000})
	})

	mux.HandleFunc("GET /api/label/{name}/values", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, db.LabelValues(r.PathValue("name")))
	})
	mux.HandleFunc("GET /api/stats", func(w http.ResponseWriter, r *http.Request) { writeJSON(w, 200, db.Stats()) })

	srv := &http.Server{Addr: env("LISTEN", ":9300"), Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go func() {
		log.Printf("listening on %s", srv.Addr)
		if err := srv.ListenAndServe(); err != http.ErrServerClosed {
			log.Fatal(err)
		}
	}()
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig
	srv.Close()
	db.Close()
	log.Print("stopped; WAL flushed")
}

func parseTime(s string) (time.Time, error) {
	f, err := strconv.ParseFloat(s, 64)
	if err != nil {
		return time.Time{}, err
	}
	return time.UnixMilli(int64(f * 1000)), nil
}

func parseStep(s string) (time.Duration, error) {
	if d, err := time.ParseDuration(s); err == nil {
		return d, nil
	}
	f, err := strconv.ParseFloat(s, 64)
	return time.Duration(f * float64(time.Second)), err
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}
