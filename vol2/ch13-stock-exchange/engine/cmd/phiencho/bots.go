package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"log"
	"math/rand/v2"
	"net/http"
	"sync/atomic"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch13/engine/internal/market"
)

// The bots keep the market alive so the UI has something to show: one market
// maker per symbol quotes both sides around the last price, and a few
// traders take liquidity. Rate is orders per second, changeable at runtime.
type bots struct {
	gw     string
	rate   atomic.Int64
	sent   atomic.Int64
	errs   atomic.Int64
	client *http.Client
}

func newBots() http.Handler {
	b := &bots{gw: env("GATEWAY", "http://127.0.0.1:8080"), client: &http.Client{Timeout: 5 * time.Second}}
	b.rate.Store(int64(envInt("BOTS_RATE", 15)))
	go b.run()
	m := http.NewServeMux()
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	m.HandleFunc("GET /config", b.handleConfig)
	m.HandleFunc("POST /config", b.handleConfig)
	return m
}

func (b *bots) handleConfig(w http.ResponseWriter, r *http.Request) {
	if r.Method == "POST" {
		var c struct {
			Rate int64 `json:"rate"`
		}
		if json.NewDecoder(r.Body).Decode(&c) == nil {
			b.rate.Store(max(0, min(c.Rate, 500)))
		}
	}
	writeJSON(w, 200, map[string]int64{"rate": b.rate.Load(), "sent": b.sent.Load(), "errors": b.errs.Load()})
}

func (b *bots) post(path string, v any, out any) error {
	body, _ := json.Marshal(v)
	resp, err := b.client.Post(b.gw+path, "application/json", bytes.NewReader(body))
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if out != nil {
		return json.NewDecoder(resp.Body).Decode(out)
	}
	return nil
}

func (b *bots) get(path string, out any) error {
	resp, err := b.client.Get(b.gw + path)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("%s: %d", path, resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

type symRow struct {
	Code string `json:"code"`
	Base int64  `json:"base"`
	Tick int64  `json:"tick"`
	Last int64  `json:"last"`
	Lo   int64  `json:"band_lo"`
	Hi   int64  `json:"band_hi"`
}

func (b *bots) run() {
	r := rand.New(rand.NewPCG(uint64(time.Now().UnixNano()), 7))
	var syms []symRow
	lastSeed, lastSyms := time.Time{}, time.Time{}
	tick := time.NewTicker(100 * time.Millisecond)
	var carry float64
	for range tick.C {
		if time.Since(lastSeed) > 10*time.Second {
			if b.post("/api/lab/seed", nil, nil) == nil {
				lastSeed = time.Now()
			}
		}
		if time.Since(lastSyms) > time.Second || len(syms) == 0 {
			if b.get("/api/symbols", &syms) == nil {
				lastSyms = time.Now()
			}
		}
		if len(syms) == 0 {
			continue
		}
		carry += float64(b.rate.Load()) / 10
		for ; carry >= 1; carry-- {
			s := syms[r.IntN(len(syms))]
			b.one(r, s)
		}
	}
}

func clamp(p, lo, hi int64) int64 { return max(lo, min(hi, p)) }

func (b *bots) one(r *rand.Rand, s symRow) {
	mid := s.Last / s.Tick * s.Tick
	// pull the price gently back toward the reference so it stays inside the band
	drift := int64(0)
	if mid > s.Base+5*s.Tick {
		drift = -s.Tick
	} else if mid < s.Base-5*s.Tick {
		drift = s.Tick
	}
	var o orderReq
	if r.IntN(100) < 65 {
		// market maker: cancel its oldest quotes now and then, quote a side
		mm := "mm-" + s.Code
		if r.IntN(10) == 0 {
			var acct struct {
				Open []market.Order `json:"open"`
			}
			if b.get("/api/accounts/"+mm, &acct) == nil && len(acct.Open) > 40 {
				for _, od := range acct.Open[:10] {
					req, _ := http.NewRequest("DELETE", fmt.Sprintf("%s/api/orders/%d?account=%s", b.gw, od.ID, mm), nil)
					if resp, err := b.client.Do(req); err == nil {
						resp.Body.Close()
					}
				}
			}
		}
		k := int64(1 + r.IntN(4))
		o = orderReq{Account: mm, Symbol: s.Code, Side: "buy", Type: "limit", Price: mid + drift - k*s.Tick, Qty: int64(10 + r.IntN(90))}
		if r.IntN(2) == 0 {
			o.Side, o.Price = "sell", mid+drift+k*s.Tick
		}
	} else {
		// taker: cross the spread with an IOC order, sometimes a market order
		o = orderReq{Account: fmt.Sprintf("bot%02d", 1+r.IntN(5)), Symbol: s.Code, Type: "limit", TIF: "ioc", Qty: int64(1 + r.IntN(30))}
		if r.IntN(2) == 0 {
			o.Side, o.Price = "buy", mid+drift+s.Tick*int64(r.IntN(3))
		} else {
			o.Side, o.Price = "sell", mid+drift-s.Tick*int64(r.IntN(3))
		}
		if r.IntN(8) == 0 {
			o.Type = "market"
		}
	}
	o.Price = clamp(o.Price, s.Lo, s.Hi)
	var res orderResp
	if err := b.post("/api/orders", o, &res); err != nil {
		if b.errs.Add(1)%50 == 1 {
			log.Printf("bots: %v", err)
		}
		return
	}
	b.sent.Add(1)
}
