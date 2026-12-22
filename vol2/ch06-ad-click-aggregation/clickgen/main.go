// clickgen pretends to be many phones and browsers clicking on ads. It sends
// batches to the ingest service and can be switched into modes that break the
// easy assumptions: duplicate sends, clicks that arrive late, and a bot that
// hammers one ad from one IP.
package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"math/rand"
	"net/http"
	"os"
	"strconv"
	"sync"
	"sync/atomic"
	"time"
)

type Click struct {
	ClickID string `json:"click_id"`
	AdID    string `json:"ad_id"`
	UserID  string `json:"user_id"`
	IP      string `json:"ip"`
	Country string `json:"country"`
	TS      int64  `json:"ts"`
}

type Modes struct {
	RPS     float64 `json:"rps"`      // clicks per second, normal traffic
	DupPct  float64 `json:"dup_pct"`  // share of batches sent twice (client retry after a timeout)
	LatePct float64 `json:"late_pct"` // share of clicks held back 30 to 90 s before sending
	BotRPS  float64 `json:"bot_rps"`  // extra clicks per second from one IP on one ad
	BotAd   string  `json:"bot_ad"`
	Paused  bool    `json:"paused"`
}

var (
	mu                                       sync.Mutex
	modes                                    = Modes{RPS: 50, BotAd: "ad-07"}
	sent, dupSent, lateSent, botSent, failed atomic.Int64
	held                                     []Click // late clicks waiting to be sent
	seq                                      atomic.Int64
	ads                                      []string
	wts                                      []float64 // ad popularity, roughly Zipf
	countries                                = []string{"VN", "VN", "VN", "TH", "ID", "PH", "SG", "JP"}
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func init() {
	n, _ := strconv.Atoi(env("ADS", "20"))
	total := 0.0
	for i := 1; i <= n; i++ {
		ads = append(ads, fmt.Sprintf("ad-%02d", i))
		w := 1 / math.Pow(float64(i), 0.9)
		wts = append(wts, w)
		total += w
	}
	for i := range wts {
		wts[i] /= total
	}
}

func pickAd(r *rand.Rand) string {
	x := r.Float64()
	for i, w := range wts {
		if x < w {
			return ads[i]
		}
		x -= w
	}
	return ads[len(ads)-1]
}

func newClick(r *rand.Rand, now int64) Click {
	u := r.Intn(5000)
	return Click{
		ClickID: fmt.Sprintf("%s-%d", host, seq.Add(1)),
		AdID:    pickAd(r),
		UserID:  fmt.Sprintf("u%04d", u),
		IP:      fmt.Sprintf("10.%d.%d.%d", u%7, u%251, (u*7)%253+1),
		Country: countries[r.Intn(len(countries))],
		TS:      now,
	}
}

var host = env("GEN_ID", "gen")

func post(url string, batch []Click) error {
	b, _ := json.Marshal(batch)
	resp, err := http.Post(url, "application/json", bytes.NewReader(b))
	if err != nil {
		return err
	}
	resp.Body.Close()
	if resp.StatusCode != http.StatusAccepted {
		return fmt.Errorf("status %d", resp.StatusCode)
	}
	return nil
}

func run(url string) {
	r := rand.New(rand.NewSource(time.Now().UnixNano()))
	tick := time.NewTicker(200 * time.Millisecond)
	carry, botCarry := 0.0, 0.0
	for range tick.C {
		mu.Lock()
		m := modes
		mu.Unlock()
		if m.Paused {
			continue
		}
		now := time.Now().UnixMilli()
		carry += m.RPS / 5
		botCarry += m.BotRPS / 5
		batch := []Click{}
		var hold []Click
		for ; carry >= 1; carry-- {
			c := newClick(r, now)
			if r.Float64()*100 < m.LatePct {
				hold = append(hold, c)
			} else {
				batch = append(batch, c)
			}
		}
		for ; botCarry >= 1; botCarry-- {
			c := newClick(r, now)
			c.AdID, c.IP, c.UserID = m.BotAd, "203.0.113.66", fmt.Sprintf("bot%03d", r.Intn(1000))
			batch = append(batch, c)
			botSent.Add(1)
		}
		// Release late clicks whose delay has passed. Their ts stays the time
		// of the click, so they belong to a minute that may already be closed.
		mu.Lock()
		held = append(held, hold...)
		keep := held[:0]
		for _, c := range held {
			if now-c.TS >= int64(30_000+int(hashDelay(c.ClickID))) {
				batch = append(batch, c)
				lateSent.Add(1)
			} else {
				keep = append(keep, c)
			}
		}
		held = keep
		mu.Unlock()
		if len(batch) == 0 {
			continue
		}
		if err := post(url, batch); err != nil {
			failed.Add(int64(len(batch)))
			continue
		}
		sent.Add(int64(len(batch)))
		if r.Float64()*100 < m.DupPct {
			// The first send worked but the client did not hear back in time
			// and sends the same batch again: same click_ids.
			if post(url, batch) == nil {
				dupSent.Add(int64(len(batch)))
			}
		}
	}
}

// 0..60 s extra delay, fixed per click so the spread is deterministic.
func hashDelay(id string) uint32 {
	var h uint32 = 2166136261
	for i := 0; i < len(id); i++ {
		h = (h ^ uint32(id[i])) * 16777619
	}
	return h % 60_000
}

func main() {
	url := env("INGEST_URL", "http://localhost:8080") + "/v1/clicks"
	if v, err := strconv.ParseFloat(env("RPS", "50"), 64); err == nil {
		modes.RPS = v
	}
	go run(url)
	mux := http.NewServeMux()
	mux.HandleFunc("/modes", func(w http.ResponseWriter, r *http.Request) {
		mu.Lock()
		defer mu.Unlock()
		if r.Method == http.MethodPost {
			next := modes
			if err := json.NewDecoder(r.Body).Decode(&next); err != nil {
				http.Error(w, err.Error(), 400)
				return
			}
			next.RPS = math.Max(0, math.Min(next.RPS, 2000))
			next.BotRPS = math.Max(0, math.Min(next.BotRPS, 2000))
			next.DupPct = math.Max(0, math.Min(next.DupPct, 100))
			next.LatePct = math.Max(0, math.Min(next.LatePct, 100))
			modes = next
		}
		json.NewEncoder(w).Encode(map[string]any{
			"modes": modes, "sent": sent.Load(), "dup_sent": dupSent.Load(), "late_sent": lateSent.Load(),
			"bot_sent": botSent.Load(), "failed": failed.Load(), "late_waiting": len(held), "ads": ads})
	})
	mux.HandleFunc("/healthz", func(w http.ResponseWriter, _ *http.Request) { w.Write([]byte("ok")) })
	addr := env("LISTEN", ":8090")
	log.Printf("clickgen on %s -> %s", addr, url)
	log.Fatal((&http.Server{Addr: addr, Handler: mux, ReadHeaderTimeout: 5 * time.Second}).ListenAndServe())
}
