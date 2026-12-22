// datanode stores chunks for the object store. It knows nothing about
// buckets or objects: only chunk ids and bytes. All placement decisions are
// made by the API service.
package main

import (
	"encoding/json"
	"errors"
	"io"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"sync/atomic"
	"time"

	"github.com/khoachung89/SystemDesignExploration/vol2/ch09/datanode/pack"
)

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

type server struct {
	id      string
	store   *pack.Store
	failed  atomic.Bool // lab: pretend this node is down
	reads   atomic.Int64
	writes  atomic.Int64
	corrupt atomic.Int64
	started time.Time
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func (s *server) chunks(w http.ResponseWriter, r *http.Request) {
	if s.failed.Load() {
		http.Error(w, "node is down (lab)", http.StatusServiceUnavailable)
		return
	}
	id := strings.TrimPrefix(r.URL.Path, "/chunks/")
	switch r.Method {
	case http.MethodPut:
		data, err := io.ReadAll(io.LimitReader(r.Body, 64<<20+1))
		if err != nil || len(data) > 64<<20 {
			http.Error(w, "chunk too large or unreadable", http.StatusBadRequest)
			return
		}
		if err := s.store.Put(id, data); err != nil {
			http.Error(w, err.Error(), http.StatusBadRequest)
			return
		}
		s.writes.Add(1)
		w.WriteHeader(http.StatusCreated)
	case http.MethodGet:
		data, err := s.store.Get(id)
		switch {
		case errors.Is(err, pack.ErrNotFound):
			http.Error(w, "not found", http.StatusNotFound)
		case errors.Is(err, pack.ErrCorrupt):
			s.corrupt.Add(1)
			w.Header().Set("x-corrupt", "1")
			http.Error(w, "checksum mismatch", http.StatusInternalServerError)
		case err != nil:
			http.Error(w, err.Error(), http.StatusInternalServerError)
		default:
			s.reads.Add(1)
			w.Header().Set("content-length", strconv.Itoa(len(data)))
			w.Write(data)
		}
	case http.MethodHead:
		if s.store.Has(id) {
			w.WriteHeader(http.StatusOK)
		} else {
			w.WriteHeader(http.StatusNotFound)
		}
	case http.MethodDelete:
		if err := s.store.Delete(id); err != nil && !errors.Is(err, pack.ErrNotFound) {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	default:
		w.WriteHeader(http.StatusMethodNotAllowed)
	}
}

func main() {
	maxPack, _ := strconv.ParseInt(env("PACK_MAX_BYTES", strconv.Itoa(64<<20)), 10, 64)
	t0 := time.Now()
	st, err := pack.Open(env("DATA_DIR", "/data"), maxPack, env("FSYNC", "1") == "1")
	if err != nil {
		log.Fatal(err)
	}
	s := &server{id: env("NODE_ID", "dn1"), store: st, started: time.Now()}
	log.Printf("%s: index rebuilt in %s, %+v", s.id, time.Since(t0).Round(time.Millisecond), st.Stats())

	http.HandleFunc("/chunks/", s.chunks)
	http.HandleFunc("/chunks", func(w http.ResponseWriter, r *http.Request) {
		if s.failed.Load() {
			http.Error(w, "node is down (lab)", http.StatusServiceUnavailable)
			return
		}
		writeJSON(w, 200, s.store.List())
	})
	http.HandleFunc("/healthz", func(w http.ResponseWriter, r *http.Request) {
		if s.failed.Load() {
			http.Error(w, "down", http.StatusServiceUnavailable)
			return
		}
		w.Write([]byte("ok"))
	})
	http.HandleFunc("/stats", func(w http.ResponseWriter, r *http.Request) {
		writeJSON(w, 200, map[string]any{
			"node": s.id, "failed": s.failed.Load(), "store": s.store.Stats(),
			"reads": s.reads.Load(), "writes": s.writes.Load(), "corrupt_reads": s.corrupt.Load(),
			"uptime_s": int(time.Since(s.started).Seconds()),
		})
	})
	http.HandleFunc("/admin/fail", func(w http.ResponseWriter, r *http.Request) {
		var b struct {
			On bool `json:"on"`
		}
		if r.Method != http.MethodPost || json.NewDecoder(r.Body).Decode(&b) != nil {
			http.Error(w, `POST {"on": true|false}`, http.StatusBadRequest)
			return
		}
		s.failed.Store(b.On)
		writeJSON(w, 200, map[string]bool{"failed": b.On})
	})
	http.HandleFunc("/admin/corrupt/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		if err := s.store.Corrupt(strings.TrimPrefix(r.URL.Path, "/admin/corrupt/")); err != nil {
			http.Error(w, err.Error(), http.StatusNotFound)
			return
		}
		writeJSON(w, 200, map[string]bool{"corrupted": true})
	})
	http.HandleFunc("/admin/compact", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodPost {
			w.WriteHeader(http.StatusMethodNotAllowed)
			return
		}
		t := time.Now()
		freed, err := s.store.Compact()
		if err != nil {
			http.Error(w, err.Error(), http.StatusInternalServerError)
			return
		}
		writeJSON(w, 200, map[string]any{"freed_bytes": freed, "ms": time.Since(t).Milliseconds(), "store": s.store.Stats()})
	})
	listen := env("LISTEN", ":9000")
	log.Printf("%s listening on %s", s.id, listen)
	log.Fatal(http.ListenAndServe(listen, nil))
}
