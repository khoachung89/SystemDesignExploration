// Broker: stores partitions on disk, leads some of them, copies the others from
// their leaders. Everything about who leads what comes from the controller.
package main

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"net/http"
	"os"
	"os/signal"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"sync/atomic"
	"syscall"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch04/broker/internal/replica"
	"github.com/khoachung89/systemdesignexploration/vol2/ch04/broker/internal/storage"
)

type assignment struct {
	Topic     string `json:"topic"`
	Partition int    `json:"partition"`
	Replicas  []int  `json:"replicas"`
	Leader    int    `json:"leader"`
	ISR       []int  `json:"isr"`
	Epoch     int    `json:"epoch"`
}

type brokerInfo struct {
	ID    int    `json:"id"`
	URL   string `json:"url"`
	Alive bool   `json:"alive"`
}

type metadata struct {
	Brokers    []brokerInfo `json:"brokers"`
	Partitions []assignment `json:"partitions"`
}

type key struct {
	topic string
	id    int
}

type Broker struct {
	id         int
	url        string
	dataDir    string
	controller string
	opt        storage.Options
	lag        time.Duration
	minISR     int

	mu       sync.RWMutex
	parts    map[key]*replica.Partition
	brokers  map[int]string
	fetchers map[key]chan struct{} // stop channels of follower loops

	paused   atomic.Bool
	produced atomic.Int64
	fetched  atomic.Int64
	client   *http.Client
}

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func envInt(k string, d int) int {
	n, err := strconv.Atoi(env(k, strconv.Itoa(d)))
	if err != nil {
		return d
	}
	return n
}

// brokerID comes from BROKER_ID, or from a StatefulSet pod name: broker-0 is broker 1.
func brokerID() int {
	if v := os.Getenv("BROKER_ID"); v != "" {
		return envInt("BROKER_ID", 1)
	}
	host, _ := os.Hostname()
	if i := strings.LastIndex(host, "-"); i >= 0 {
		if n, err := strconv.Atoi(host[i+1:]); err == nil {
			return n + 1
		}
	}
	return 1
}

func main() {
	b := &Broker{
		id:         brokerID(),
		url:        env("ADVERTISED_URL", "http://localhost:9091"),
		dataDir:    env("DATA_DIR", "/data"),
		controller: env("CONTROLLER_URL", "http://localhost:8000"),
		opt: storage.Options{
			SegmentBytes:   int64(envInt("SEGMENT_BYTES", 1<<20)),
			RetentionBytes: int64(envInt("RETENTION_BYTES", 64<<20)),
		},
		lag:      time.Duration(envInt("REPLICA_LAG_MS", 10000)) * time.Millisecond,
		minISR:   envInt("MIN_ISR", 2),
		parts:    map[key]*replica.Partition{},
		brokers:  map[int]string{},
		fetchers: map[key]chan struct{}{},
		client:   &http.Client{Timeout: 5 * time.Second},
	}
	if v := os.Getenv("START_PAUSED"); v == "1" {
		b.paused.Store(true)
	}
	go b.heartbeatLoop()
	go b.isrLoop()
	go b.syncLoop(time.Duration(envInt("FSYNC_MS", 1000)) * time.Millisecond)

	mux := http.NewServeMux()
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	mux.HandleFunc("POST /v1/produce/{topic}/{p}", b.live(b.produce))
	mux.HandleFunc("GET /v1/fetch/{topic}/{p}", b.live(b.fetch))
	mux.HandleFunc("GET /v1/state", b.state)
	mux.HandleFunc("POST /admin/pause", func(w http.ResponseWriter, _ *http.Request) {
		b.paused.Store(true)
		log.Printf("paused: no heartbeats, no requests, no copying")
		w.WriteHeader(204)
	})
	mux.HandleFunc("POST /admin/resume", func(w http.ResponseWriter, _ *http.Request) {
		b.paused.Store(false)
		log.Printf("resumed")
		w.WriteHeader(204)
	})
	srv := &http.Server{Addr: env("LISTEN", ":9091"), Handler: mux}
	go func() {
		ch := make(chan os.Signal, 1)
		signal.Notify(ch, syscall.SIGTERM, syscall.SIGINT)
		<-ch
		srv.Close()
	}()
	log.Printf("broker %d at %s, controller %s", b.id, b.url, b.controller)
	if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
		log.Fatal(err)
	}
	b.mu.Lock()
	for _, p := range b.parts {
		p.Log.Close()
	}
	b.mu.Unlock()
}

// live makes a paused broker look dead to clients and other brokers.
func (b *Broker) live(h http.HandlerFunc) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		if b.paused.Load() {
			http.Error(w, "broker paused", http.StatusServiceUnavailable)
			return
		}
		h(w, r)
	}
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func errJSON(w http.ResponseWriter, code int, msg string, extra map[string]any) {
	body := map[string]any{"error": msg}
	for k, v := range extra {
		body[k] = v
	}
	writeJSON(w, code, body)
}

func (b *Broker) part(r *http.Request) (*replica.Partition, bool) {
	id, err := strconv.Atoi(r.PathValue("p"))
	if err != nil {
		return nil, false
	}
	b.mu.RLock()
	defer b.mu.RUnlock()
	p, ok := b.parts[key{r.PathValue("topic"), id}]
	return p, ok
}

type produceReq struct {
	Records []struct {
		Key   string `json:"key"`
		Value string `json:"value"`
	} `json:"records"`
}

// produce: POST /v1/produce/{topic}/{p}?acks=0|1|all
func (b *Broker) produce(w http.ResponseWriter, r *http.Request) {
	p, ok := b.part(r)
	if !ok {
		errJSON(w, 404, "unknown partition", nil)
		return
	}
	role, epoch, leader := p.Role()
	if role != replica.Leader {
		errJSON(w, 421, "not leader", map[string]any{"leader": leader})
		return
	}
	var req produceReq
	if err := json.NewDecoder(http.MaxBytesReader(w, r.Body, 4<<20)).Decode(&req); err != nil || len(req.Records) == 0 {
		errJSON(w, 400, "body must be {records:[{key,value}]}", nil)
		return
	}
	acks := r.URL.Query().Get("acks")
	if acks == "" {
		acks = "all"
	}
	if acks == "all" && p.ISRSize() < b.minISR {
		errJSON(w, 503, "not enough in-sync replicas", map[string]any{"isr": p.ISRSize(), "min_isr": b.minISR})
		return
	}
	keys := make([]string, len(req.Records))
	vals := make([]string, len(req.Records))
	for i, rec := range req.Records {
		keys[i], vals[i] = rec.Key, rec.Value
	}
	start := time.Now()
	base, err := p.Log.Append(keys, vals)
	if err != nil {
		errJSON(w, 500, err.Error(), nil)
		return
	}
	p.Appended()
	b.produced.Add(int64(len(vals)))
	last := base + uint64(len(vals))
	if acks == "all" && !p.WaitHW(last, epoch, 5*time.Second) {
		// Written on the leader but not confirmed by the ISR: the client should retry.
		errJSON(w, 504, "not replicated in time", map[string]any{"base_offset": base})
		return
	}
	writeJSON(w, 200, map[string]any{"base_offset": base, "count": len(vals), "acks": acks, "broker": b.id,
		"ms": float64(time.Since(start).Microseconds()) / 1000})
}

// fetch: GET /v1/fetch/{topic}/{p}?offset=N&max_bytes=&wait_ms=&replica=ID&epoch=E
func (b *Broker) fetch(w http.ResponseWriter, r *http.Request) {
	p, ok := b.part(r)
	if !ok {
		errJSON(w, 404, "unknown partition", nil)
		return
	}
	q := r.URL.Query()
	from, err := strconv.ParseUint(q.Get("offset"), 10, 64)
	if err != nil {
		errJSON(w, 400, "offset required", nil)
		return
	}
	maxBytes, _ := strconv.Atoi(q.Get("max_bytes"))
	if maxBytes <= 0 || maxBytes > 4<<20 {
		maxBytes = 1 << 20
	}
	wait, _ := strconv.Atoi(q.Get("wait_ms"))
	if wait > 5000 {
		wait = 5000
	}
	role, epoch, leader := p.Role()
	if role != replica.Leader {
		errJSON(w, 421, "not leader", map[string]any{"leader": leader})
		return
	}
	replicaID, isReplica := -1, q.Get("replica") != ""
	if isReplica {
		replicaID, _ = strconv.Atoi(q.Get("replica"))
		if e, _ := strconv.Atoi(q.Get("epoch")); e != epoch {
			errJSON(w, 409, "epoch mismatch", map[string]any{"epoch": epoch})
			return
		}
		p.FollowerFetched(replicaID, from)
	}
	if wait > 0 {
		p.WaitData(from, isReplica, time.Duration(wait)*time.Millisecond)
	}
	limit := p.HW()
	if isReplica {
		limit = p.Log.End()
	}
	recs, err := p.Log.Read(from, limit, maxBytes)
	if errors.Is(err, storage.ErrOutOfRange) {
		errJSON(w, 416, "offset out of range", map[string]any{"start": p.Log.Start(), "end": limit})
		return
	}
	if err != nil {
		errJSON(w, 500, err.Error(), nil)
		return
	}
	if recs == nil {
		recs = []storage.Record{}
	}
	if !isReplica {
		b.fetched.Add(int64(len(recs)))
	}
	writeJSON(w, 200, map[string]any{"records": recs, "hw": p.HW(), "leo": p.Log.End(), "start": p.Log.Start(), "epoch": epoch})
}

func (b *Broker) views() []map[string]any {
	b.mu.RLock()
	defer b.mu.RUnlock()
	out := []map[string]any{}
	for k, p := range b.parts {
		v := p.View()
		out = append(out, map[string]any{"topic": k.topic, "partition": k.id, "role": v.Role, "epoch": v.Epoch,
			"leader": v.Leader, "isr": v.ISR, "hw": v.HW, "leo": v.LEO, "start": v.Start, "bytes": v.Bytes, "segments": v.Segments})
	}
	return out
}

func (b *Broker) state(w http.ResponseWriter, _ *http.Request) {
	writeJSON(w, 200, map[string]any{"id": b.id, "paused": b.paused.Load(), "produced": b.produced.Load(),
		"fetched": b.fetched.Load(), "partitions": b.views()})
}

// heartbeatLoop tells the controller we are alive (with our partition offsets)
// and gets back the current assignments.
func (b *Broker) heartbeatLoop() {
	for {
		time.Sleep(time.Second)
		if b.paused.Load() {
			continue
		}
		body, _ := json.Marshal(map[string]any{"id": b.id, "url": b.url, "paused": false,
			"produced": b.produced.Load(), "fetched": b.fetched.Load(), "partitions": b.views()})
		resp, err := b.client.Post(b.controller+"/internal/heartbeat", "application/json", bytes.NewReader(body))
		if err != nil {
			log.Printf("heartbeat: %v", err)
			continue
		}
		var md metadata
		err = json.NewDecoder(resp.Body).Decode(&md)
		resp.Body.Close()
		if err != nil || resp.StatusCode != 200 {
			log.Printf("heartbeat: status %d %v", resp.StatusCode, err)
			continue
		}
		b.apply(md)
	}
}

func (b *Broker) apply(md metadata) {
	b.mu.Lock()
	for _, br := range md.Brokers {
		b.brokers[br.ID] = br.URL
	}
	b.mu.Unlock()
	for _, a := range md.Partitions {
		mine := false
		for _, r := range a.Replicas {
			mine = mine || r == b.id
		}
		if !mine {
			continue
		}
		p, err := b.ensure(a.Topic, a.Partition)
		if err != nil {
			log.Printf("open %s-%d: %v", a.Topic, a.Partition, err)
			continue
		}
		role, epoch, leader := p.Role()
		switch {
		case a.Leader == b.id && (role != replica.Leader || epoch != a.Epoch):
			b.stopFetcher(a.Topic, a.Partition)
			p.BecomeLeader(a.Epoch, a.Replicas, a.ISR, b.id)
			log.Printf("%s-%d: leader for epoch %d (LEO %d, HW %d)", a.Topic, a.Partition, a.Epoch, p.Log.End(), p.HW())
		case a.Leader != b.id && a.Leader > 0 && (role != replica.Follower || epoch != a.Epoch || leader != a.Leader):
			b.stopFetcher(a.Topic, a.Partition)
			end, cut, err := p.BecomeFollower(a.Epoch, a.Leader, a.Replicas)
			if err != nil {
				log.Printf("%s-%d: truncate: %v", a.Topic, a.Partition, err)
				continue
			}
			if cut > 0 {
				log.Printf("%s-%d: follower of %d, cut %d unconfirmed records (LEO %d -> %d)", a.Topic, a.Partition, a.Leader, cut, end, end-cut)
			} else {
				log.Printf("%s-%d: follower of %d for epoch %d", a.Topic, a.Partition, a.Leader, a.Epoch)
			}
			b.startFetcher(p, a.Epoch, a.Leader)
		}
	}
}

func (b *Broker) ensure(topic string, id int) (*replica.Partition, error) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if p, ok := b.parts[key{topic, id}]; ok {
		return p, nil
	}
	l, err := storage.Open(filepath.Join(b.dataDir, fmt.Sprintf("%s-%d", topic, id)), b.opt)
	if err != nil {
		return nil, err
	}
	p := replica.New(topic, id, l)
	b.parts[key{topic, id}] = p
	return p, nil
}

func (b *Broker) stopFetcher(topic string, id int) {
	b.mu.Lock()
	defer b.mu.Unlock()
	if ch, ok := b.fetchers[key{topic, id}]; ok {
		close(ch)
		delete(b.fetchers, key{topic, id})
	}
}

// startFetcher runs the follower loop: keep asking the leader for records after our LEO.
func (b *Broker) startFetcher(p *replica.Partition, epoch, leader int) {
	stop := make(chan struct{})
	b.mu.Lock()
	b.fetchers[key{p.Topic, p.ID}] = stop
	b.mu.Unlock()
	go func() {
		client := &http.Client{Timeout: 4 * time.Second}
		for {
			select {
			case <-stop:
				return
			default:
			}
			if b.paused.Load() {
				time.Sleep(200 * time.Millisecond)
				continue
			}
			b.mu.RLock()
			base := b.brokers[leader]
			b.mu.RUnlock()
			url := fmt.Sprintf("%s/v1/fetch/%s/%d?offset=%d&replica=%d&epoch=%d&wait_ms=500",
				base, p.Topic, p.ID, p.Log.End(), b.id, epoch)
			resp, err := client.Get(url)
			if err != nil {
				time.Sleep(300 * time.Millisecond)
				continue
			}
			var body struct {
				Records []storage.Record `json:"records"`
				HW      uint64           `json:"hw"`
				Start   uint64           `json:"start"`
			}
			err = json.NewDecoder(resp.Body).Decode(&body)
			resp.Body.Close()
			switch {
			case resp.StatusCode == 416:
				// The leader already deleted what we are missing: start over from its oldest record.
				p.Log.Truncate(0)
				log.Printf("%s-%d: too far behind, resetting", p.Topic, p.ID)
				continue
			case resp.StatusCode != 200 || err != nil:
				time.Sleep(300 * time.Millisecond)
				continue
			}
			if len(body.Records) > 0 {
				if err := p.Log.AppendCopies(body.Records); err != nil {
					log.Printf("%s-%d: copy: %v", p.Topic, p.ID, err)
					time.Sleep(time.Second)
					continue
				}
			}
			p.SetHWFromLeader(body.HW)
		}
	}()
}

// isrLoop: as leader, drop slow followers from the ISR and add back caught-up ones,
// then tell the controller so it only elects leaders from up-to-date copies.
func (b *Broker) isrLoop() {
	for range time.Tick(500 * time.Millisecond) {
		if b.paused.Load() {
			continue
		}
		b.mu.RLock()
		parts := make([]*replica.Partition, 0, len(b.parts))
		for _, p := range b.parts {
			parts = append(parts, p)
		}
		b.mu.RUnlock()
		for _, p := range parts {
			isr, changed := p.CheckISR(b.id, b.lag)
			if !changed {
				continue
			}
			_, epoch, _ := p.Role()
			body, _ := json.Marshal(map[string]any{"topic": p.Topic, "partition": p.ID, "isr": isr, "epoch": epoch, "leader": b.id})
			resp, err := b.client.Post(b.controller+"/internal/isr", "application/json", bytes.NewReader(body))
			if err == nil {
				resp.Body.Close()
			}
			log.Printf("%s-%d: ISR now %v", p.Topic, p.ID, isr)
		}
	}
}

func (b *Broker) syncLoop(every time.Duration) {
	for range time.Tick(every) {
		b.mu.RLock()
		for _, p := range b.parts {
			p.Log.Sync()
		}
		b.mu.RUnlock()
	}
}
