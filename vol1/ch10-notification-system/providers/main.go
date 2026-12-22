// providers pretends to be three outside services: a push gateway (like APNs/FCM),
// an SMS gateway and an email service. Each can be slowed down, made to fail or
// throttled from the UI, so the notification workers' retries can be watched.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"math/rand/v2"
	"net/http"
	"os"
	"strings"
	"sync"
	"time"
)

type channelConfig struct {
	FailRate  float64 `json:"fail_rate"`  // share of calls answered with 503
	LatencyMs int     `json:"latency_ms"` // added to every call
	RatePerS  int     `json:"rate_per_s"` // above this: 429. 0 = unlimited
	Down      bool    `json:"down"`       // every call fails with 503
}

type message struct {
	ID      string    `json:"id"`
	Channel string    `json:"channel"`
	To      string    `json:"to"`
	Title   string    `json:"title"`
	Body    string    `json:"body"`
	At      time.Time `json:"at"`
}

type counters struct {
	Accepted     int `json:"accepted"`
	Failed503    int `json:"failed_503"`
	Throttled429 int `json:"throttled_429"`
	Rejected4xx  int `json:"rejected_4xx"`
	Duplicates   int `json:"duplicates_ignored"`
}

type server struct {
	mu       sync.Mutex
	cfg      map[string]*channelConfig
	stats    map[string]*counters
	seen     map[string]string // idempotency key -> message id
	inbox    map[string][]message
	buckets  map[string][]time.Time
	seq      int
	callback string
}

var channels = []string{"push", "sms", "email"}

func newServer(callback string) *server {
	s := &server{callback: callback}
	s.reset()
	return s
}

func (s *server) reset() {
	s.cfg = map[string]*channelConfig{}
	s.stats = map[string]*counters{}
	for _, c := range channels {
		s.cfg[c] = &channelConfig{LatencyMs: 20}
		s.stats[c] = &counters{}
	}
	s.seen = map[string]string{}
	s.inbox = map[string][]message{}
	s.buckets = map[string][]time.Time{}
}

// allow is a sliding one-second window per channel.
func (s *server) allow(ch string, now time.Time, limit int) bool {
	if limit <= 0 {
		return true
	}
	kept := s.buckets[ch][:0]
	for _, t := range s.buckets[ch] {
		if now.Sub(t) < time.Second {
			kept = append(kept, t)
		}
	}
	s.buckets[ch] = kept
	if len(kept) >= limit {
		return false
	}
	s.buckets[ch] = append(kept, now)
	return true
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

// validate is what each real service would check about the address.
func validate(ch, to string) (int, string) {
	switch ch {
	case "push":
		if strings.HasPrefix(to, "dead-") {
			return http.StatusGone, "token không còn hợp lệ (app đã gỡ)"
		}
	case "sms":
		if !strings.HasPrefix(to, "+") || len(to) < 8 {
			return http.StatusBadRequest, "số điện thoại phải ở dạng quốc tế, ví dụ +84..."
		}
	case "email":
		if !strings.Contains(to, "@") {
			return http.StatusBadRequest, "địa chỉ email không hợp lệ"
		}
	}
	return 0, ""
}

func (s *server) send(w http.ResponseWriter, r *http.Request, ch string) {
	var in struct{ To, Title, Body string }
	if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
		writeJSON(w, 400, map[string]string{"error": "JSON không hợp lệ"})
		return
	}
	key := r.Header.Get("Idempotency-Key")

	s.mu.Lock()
	cfg := *s.cfg[ch]
	st := s.stats[ch]
	s.mu.Unlock()
	time.Sleep(time.Duration(cfg.LatencyMs) * time.Millisecond)

	s.mu.Lock()
	defer s.mu.Unlock()
	if key != "" {
		if id, ok := s.seen[ch+"|"+key]; ok {
			st.Duplicates++
			writeJSON(w, 200, map[string]any{"id": id, "duplicate": true})
			return
		}
	}
	if !s.allow(ch, time.Now(), cfg.RatePerS) {
		st.Throttled429++
		w.Header().Set("Retry-After", "1")
		writeJSON(w, 429, map[string]string{"error": "vượt giới hạn tốc độ của nhà cung cấp"})
		return
	}
	if cfg.Down || rand.Float64() < cfg.FailRate {
		st.Failed503++
		writeJSON(w, 503, map[string]string{"error": "nhà cung cấp tạm lỗi"})
		return
	}
	if code, msg := validate(ch, in.To); code != 0 {
		st.Rejected4xx++
		writeJSON(w, code, map[string]string{"error": msg})
		return
	}
	s.seq++
	m := message{ID: fmt.Sprintf("%s-%06d", ch, s.seq), Channel: ch, To: in.To, Title: in.Title, Body: in.Body, At: time.Now()}
	if key != "" {
		s.seen[ch+"|"+key] = m.ID
	}
	box := append(s.inbox[in.To], m)
	if len(box) > 100 {
		box = box[len(box)-100:]
	}
	s.inbox[in.To] = box
	st.Accepted++
	if s.callback != "" {
		go s.report(m.ID)
	}
	writeJSON(w, 202, map[string]any{"id": m.ID})
}

// report tells the sender later that the message reached the device, like a delivery receipt.
func (s *server) report(id string) {
	time.Sleep(time.Duration(200+rand.IntN(400)) * time.Millisecond)
	b, _ := json.Marshal(map[string]string{"provider_id": id, "status": "delivered"})
	resp, err := http.Post(s.callback, "application/json", bytes.NewReader(b))
	if err == nil {
		resp.Body.Close()
	}
}

func (s *server) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	path := strings.Trim(r.URL.Path, "/")
	for _, ch := range channels {
		if path == ch+"/send" && r.Method == http.MethodPost {
			s.send(w, r, ch)
			return
		}
	}
	switch {
	case path == "healthz":
		w.Write([]byte("ok"))
	case path == "__config" && r.Method == http.MethodGet:
		s.mu.Lock()
		defer s.mu.Unlock()
		writeJSON(w, 200, map[string]any{"config": s.cfg, "stats": s.stats})
	case path == "__config" && r.Method == http.MethodPost:
		var in map[string]channelConfig
		if err := json.NewDecoder(r.Body).Decode(&in); err != nil {
			writeJSON(w, 400, map[string]string{"error": err.Error()})
			return
		}
		s.mu.Lock()
		for ch, c := range in {
			if _, ok := s.cfg[ch]; ok {
				c := c
				s.cfg[ch] = &c
			}
		}
		out := map[string]any{"config": s.cfg, "stats": s.stats}
		s.mu.Unlock()
		writeJSON(w, 200, out)
	case path == "__reset" && r.Method == http.MethodPost:
		s.mu.Lock()
		s.reset()
		s.mu.Unlock()
		writeJSON(w, 200, map[string]bool{"ok": true})
	case path == "__inbox":
		s.mu.Lock()
		defer s.mu.Unlock()
		out := []message{}
		for _, to := range strings.Split(r.URL.Query().Get("to"), ",") {
			out = append(out, s.inbox[to]...)
		}
		writeJSON(w, 200, out)
	default:
		http.NotFound(w, r)
	}
}

func main() {
	addr := os.Getenv("LISTEN")
	if addr == "" {
		addr = ":8090"
	}
	cb := os.Getenv("CALLBACK_URL") // e.g. http://api:8080/api/callbacks
	log.Printf("providers on %s, delivery reports to %q", addr, cb)
	log.Fatal(http.ListenAndServe(addr, newServer(cb)))
}
