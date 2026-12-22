// ingest receives click events over HTTP and appends them, unchanged, to a
// partitioned log (Redis Streams clicks:0 .. clicks:N-1). It does no counting
// and no de-duplication: the log is the source of truth that the streaming
// aggregator, the raw archiver and any later recalculation all read from.
package main

import (
	"encoding/json"
	"hash/fnv"
	"log"
	"net/http"
	"os"
	"strconv"
	"sync/atomic"
	"time"
)

type Click struct {
	ClickID string `json:"click_id"`
	AdID    string `json:"ad_id"`
	UserID  string `json:"user_id"`
	IP      string `json:"ip"`
	Country string `json:"country"`
	TS      int64  `json:"ts"` // event time, ms since epoch, set by the client
	Recv    int64  `json:"recv,omitempty"`
}

var (
	accepted, rejected, batches atomic.Int64
	partitions                  int
	maxLen                      string
	rdb                         *Redis
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

// Partition by ad: every click for one ad lands in the same partition, so one
// aggregator sees all of them and can count without talking to the others.
func partition(adID string) int {
	h := fnv.New32a()
	h.Write([]byte(adID))
	return int(h.Sum32() % uint32(partitions))
}

func valid(c *Click, now int64) bool {
	if c.ClickID == "" || c.AdID == "" || len(c.ClickID) > 64 || len(c.AdID) > 32 || len(c.Country) > 2 {
		return false
	}
	// Event time may be late (phones offline) but not from the future,
	// and not older than a day.
	return c.TS <= now+5_000 && c.TS > now-86_400_000
}

func handleClicks(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		http.Error(w, "POST only", http.StatusMethodNotAllowed)
		return
	}
	var in []Click
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(&in); err != nil {
		http.Error(w, "bad json: "+err.Error(), http.StatusBadRequest)
		return
	}
	now := time.Now().UnixMilli()
	cmds := make([][]string, 0, len(in))
	bad := 0
	for i := range in {
		c := &in[i]
		if !valid(c, now) {
			bad++
			continue
		}
		c.Recv = now
		b, _ := json.Marshal(c)
		key := "clicks:" + strconv.Itoa(partition(c.AdID))
		cmds = append(cmds, []string{"XADD", key, "MAXLEN", "~", maxLen, "*", "d", string(b)})
	}
	if len(cmds) > 0 {
		if _, err := rdb.Pipeline(cmds); err != nil {
			// Nothing acknowledged: the client retries the whole batch.
			// Duplicates from that retry are removed later by click_id.
			http.Error(w, "log unavailable: "+err.Error(), http.StatusServiceUnavailable)
			return
		}
	}
	accepted.Add(int64(len(cmds)))
	rejected.Add(int64(bad))
	batches.Add(1)
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(http.StatusAccepted)
	json.NewEncoder(w).Encode(map[string]int{"accepted": len(cmds), "rejected": bad})
}

func main() {
	partitions, _ = strconv.Atoi(env("PARTITIONS", "2"))
	maxLen = env("STREAM_MAXLEN", "2000000")
	rdb = NewRedis(env("REDIS_ADDR", "localhost:6379"))
	mux := http.NewServeMux()
	mux.HandleFunc("/v1/clicks", handleClicks)
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) {
		if _, err := rdb.Do("PING"); err != nil {
			http.Error(w, err.Error(), 503)
			return
		}
		w.Write([]byte("ok"))
	})
	mux.HandleFunc("/stats", func(w http.ResponseWriter, _ *http.Request) {
		json.NewEncoder(w).Encode(map[string]int64{
			"accepted": accepted.Load(), "rejected": rejected.Load(), "batches": batches.Load(), "partitions": int64(partitions)})
	})
	addr := env("LISTEN", ":8080")
	log.Printf("ingest on %s, %d partitions", addr, partitions)
	srv := &http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
