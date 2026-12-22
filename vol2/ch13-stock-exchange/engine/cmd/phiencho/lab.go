package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"math/rand/v2"
	"net/http"
	"sort"
	"sync"
	"sync/atomic"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch13/engine/internal/market"
)

// Lab accounts: 20 people, 3 market makers and 5 trading bots, all invented.
func labAccounts() []string {
	var out []string
	for i := 1; i <= 20; i++ {
		out = append(out, fmt.Sprintf("nd%02d", i))
	}
	for _, s := range market.Symbols {
		out = append(out, "mm-"+s.Code)
	}
	for i := 1; i <= 5; i++ {
		out = append(out, fmt.Sprintf("bot%02d", i))
	}
	return out
}

// seed funds every lab account once. The client id "seed-v1" makes it safe
// to call as often as you like: the engine answers "duplicate" afterwards.
func (g *gateway) seed(ctx context.Context) (funded, already int, err error) {
	for _, a := range labAccounts() {
		shares := map[string]int64{}
		cash := int64(2_000_000_000)
		qty := int64(20_000)
		if a[:2] == "mm" {
			cash, qty = 20_000_000_000, 200_000
		}
		for _, s := range market.Symbols {
			shares[s.Code] = qty
		}
		res, e := g.submit(ctx, market.Cmd{Type: "fund", Account: a, ClientID: "seed-v1", Cash: cash, Shares: shares})
		if e != nil {
			return funded, already, e
		}
		if res.Status == "duplicate" {
			already++
		} else {
			funded++
		}
	}
	return
}

func (g *gateway) handleSeed(w http.ResponseWriter, r *http.Request) {
	f, a, err := g.seed(r.Context())
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, 200, map[string]int{"funded": f, "already_funded": a})
}

func pct(sorted []int64, p float64) float64 {
	if len(sorted) == 0 {
		return 0
	}
	return float64(sorted[min(len(sorted)-1, int(float64(len(sorted))*p))]) / 1000
}

func (g *gateway) engineStats(u string) map[string]any {
	resp, err := g.fast.Get(u + "/stats")
	if err != nil {
		return nil
	}
	defer resp.Body.Close()
	var m map[string]any
	_ = json.NewDecoder(resp.Body).Decode(&m)
	return m
}

// handleBurst fires n limit orders near the last price from many accounts in
// parallel, through the same risk checks and retry path as a real client.
func (g *gateway) handleBurst(w http.ResponseWriter, r *http.Request) {
	var p struct {
		N           int `json:"n"`
		Concurrency int `json:"concurrency"`
		IOCPct      int `json:"ioc_pct"`
	}
	p.N, p.Concurrency, p.IOCPct = 2000, 16, 20
	_ = json.NewDecoder(r.Body).Decode(&p)
	p.N, p.Concurrency = max(1, min(p.N, 50000)), max(1, min(p.Concurrency, 128))
	if _, _, err := g.seed(r.Context()); err != nil {
		writeJSON(w, 503, map[string]string{"error": err.Error()})
		return
	}
	ref := g.refPrices()
	leader := g.leaderURL()
	before := g.engineStats(leader)
	people := labAccounts()[:20]
	var (
		mu       sync.Mutex
		lat      []int64
		statuses = map[string]int{}
		reasons  = map[string]int{}
		retried  atomic.Int64
		next     atomic.Int64
		wg       sync.WaitGroup
	)
	start := time.Now()
	for wkr := 0; wkr < p.Concurrency; wkr++ {
		wg.Add(1)
		go func(seed uint64) {
			defer wg.Done()
			rnd := rand.New(rand.NewPCG(seed, uint64(time.Now().UnixNano())))
			for next.Add(1) <= int64(p.N) {
				sym := market.Symbols[rnd.IntN(len(market.Symbols))]
				side := "buy"
				if rnd.IntN(2) == 0 {
					side = "sell"
				}
				o := orderReq{Account: people[rnd.IntN(len(people))], Symbol: sym.Code, Side: side, Type: "limit",
					Price: ref[sym.Code]/sym.Tick*sym.Tick + int64(rnd.IntN(11)-5)*sym.Tick, Qty: int64(1 + rnd.IntN(40)), TIF: "gtc"}
				if rnd.IntN(100) < p.IOCPct {
					o.TIF = "ioc"
				}
				res, _, _ := g.place(r.Context(), o)
				mu.Lock()
				statuses[res.Status]++
				if res.Reason != "" {
					reasons[res.Reason]++
				}
				if res.Tries > 1 {
					retried.Add(1)
				}
				if res.LatencyUS > 0 {
					lat = append(lat, res.LatencyUS)
				}
				mu.Unlock()
			}
		}(uint64(wkr))
	}
	wg.Wait()
	el := time.Since(start)
	sort.Slice(lat, func(i, j int) bool { return lat[i] < lat[j] })
	after := g.engineStats(g.leaderURL())
	var batchInfo any
	if before != nil && after != nil {
		jb, _ := before["journal"].(map[string]any)
		ja, _ := after["journal"].(map[string]any)
		if jb != nil && ja != nil {
			db := ja["batches"].(float64) - jb["batches"].(float64)
			de := ja["entries"].(float64) - jb["entries"].(float64)
			if db > 0 {
				batchInfo = map[string]any{"fsyncs": db, "commands": de, "avg_batch": de / db, "fsync_on": ja["fsync"]}
			}
		}
	}
	writeJSON(w, 200, map[string]any{
		"orders": p.N, "concurrency": p.Concurrency, "seconds": el.Seconds(), "per_second": float64(p.N) / el.Seconds(),
		"p50_ms": pct(lat, .50), "p90_ms": pct(lat, .90), "p99_ms": pct(lat, .99), "max_ms": pct(lat, 1),
		"statuses": statuses, "reasons": reasons, "retried": retried.Load(), "group_commit": batchInfo,
	})
}

type verifyOut struct {
	Name   string         `json:"name"`
	Role   string         `json:"role"`
	Seq    int64          `json:"seq"`
	ESeq   int64          `json:"eseq"`
	Digest string         `json:"digest"`
	Checks []market.Check `json:"checks"`
}

func (g *gateway) verify(u string) (*verifyOut, error) {
	resp, err := g.client.Get(u + "/verify")
	if err != nil {
		return nil, err
	}
	defer resp.Body.Close()
	var v verifyOut
	return &v, json.NewDecoder(resp.Body).Decode(&v)
}

// handleCheck verifies the primary's books, that every standby replayed to
// exactly the same state, and that the reporter has every trade.
func (g *gateway) handleCheck(w http.ResponseWriter, r *http.Request) {
	leader := g.leaderURL()
	if leader == "" {
		writeJSON(w, 503, map[string]string{"error": "chưa có máy chính"})
		return
	}
	lv, err := g.verify(leader)
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": err.Error()})
		return
	}
	checks := append([]market.Check{}, lv.Checks...)
	g.mu.RLock()
	var others []string
	for _, v := range g.views {
		if v.URL != leader && v.Up {
			others = append(others, v.URL)
		}
	}
	g.mu.RUnlock()
	// The primary keeps moving while bots trade, so compare a standby only
	// when both report the same sequence number. Try for up to two seconds.
	for _, u := range others {
		matched := false
		var last *verifyOut
		for i := 0; i < 40 && !matched; i++ {
			a, e1 := g.verify(leader)
			b, e2 := g.verify(u)
			if e1 != nil || e2 != nil {
				break
			}
			last = b
			if a.Seq == b.Seq {
				matched = true
				checks = append(checks, market.Check{Name: "Máy dự phòng " + b.Name + " giống hệt máy chính",
					OK: a.Digest == b.Digest, Detail: fmt.Sprintf("seq %d, dấu vân tay %s / %s", a.Seq, a.Digest, b.Digest)})
			} else {
				time.Sleep(50 * time.Millisecond)
			}
		}
		if !matched && last != nil {
			checks = append(checks, market.Check{Name: "Máy dự phòng " + last.Name + " bắt kịp máy chính", OK: false,
				Detail: fmt.Sprintf("dự phòng ở seq %d, chưa lần nào bằng máy chính trong 2 giây", last.Seq)})
		}
	}
	// reporter: every event should end up in PostgreSQL
	var rep struct {
		Cursor int64 `json:"cursor"`
		Trades int64 `json:"trades"`
	}
	var engineTrades int64
	ok := false
	for i := 0; i < 30; i++ {
		resp, err := g.client.Get(g.reporter + "/history/stats")
		if err != nil {
			break
		}
		_ = json.NewDecoder(resp.Body).Decode(&rep)
		resp.Body.Close()
		lv2, err := g.verify(leader)
		if err != nil {
			break
		}
		st := g.engineStats(leader)
		engineTrades = 0
		if syms, _ := st["symbols"].(map[string]any); syms != nil {
			for _, s := range syms {
				engineTrades += int64(s.(map[string]any)["trades"].(float64))
			}
		}
		if rep.Cursor == lv2.ESeq {
			ok = rep.Trades == engineTrades
			break
		}
		time.Sleep(100 * time.Millisecond)
	}
	checks = append(checks, market.Check{Name: "Kho báo cáo (PostgreSQL) đã ghi đủ mọi giao dịch", OK: ok,
		Detail: fmt.Sprintf("báo cáo đọc tới sự kiện %d, có %d giao dịch; engine có %d giao dịch", rep.Cursor, rep.Trades, engineTrades)})
	all := true
	for _, c := range checks {
		all = all && c.OK
	}
	writeJSON(w, 200, map[string]any{"ok": all, "seq": lv.Seq, "eseq": lv.ESeq, "checks": checks})
}

// handleReset wipes the engines and the reporter, then funds the lab accounts again.
func (g *gateway) handleReset(w http.ResponseWriter, r *http.Request) {
	leader := g.leaderURL()
	g.mu.RLock()
	urls := []string{}
	if leader != "" {
		urls = append(urls, leader)
	}
	for _, v := range g.views {
		if v.URL != leader {
			urls = append(urls, v.URL)
		}
	}
	g.mu.RUnlock()
	for _, u := range urls {
		if resp, err := g.client.Post(u+"/admin/reset", "application/json", nil); err == nil {
			resp.Body.Close()
		}
	}
	if resp, err := g.client.Post(g.reporter+"/admin/reset", "application/json", nil); err == nil {
		io.Copy(io.Discard, resp.Body)
		resp.Body.Close()
	}
	f, a, err := g.seed(r.Context())
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, 200, map[string]any{"reset": len(urls), "funded": f, "already_funded": a})
}
