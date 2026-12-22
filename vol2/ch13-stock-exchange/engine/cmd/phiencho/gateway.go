package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"net/http/httputil"
	"net/url"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch13/engine/internal/market"
)

// The gateway is the only door clients use. It checks every order before the
// engine sees it (pre-trade risk), finds the current primary, retries safely
// with a client order id, and decides when the standby must take over.

type engineView struct {
	URL     string          `json:"url"`
	Up      bool            `json:"up"`
	Stats   json.RawMessage `json:"stats,omitempty"`
	Role    string          `json:"role"`
	Epoch   int64           `json:"epoch"`
	Seq     int64           `json:"seq"`
	Name    string          `json:"name"`
	misses  int
	symbols map[string]struct {
		Last int64 `json:"last"`
		Bid  int64 `json:"bid"`
		Ask  int64 `json:"ask"`
	}
}

type failoverNote struct {
	At   time.Time `json:"at"`
	What string    `json:"what"`
}

type gateway struct {
	engines  []string
	reporter string
	bots     string
	autoMS   int
	band     float64
	maxQty   int64
	client   *http.Client
	fast     *http.Client

	mu        sync.RWMutex
	views     []*engineView
	leader    string
	downSince time.Time
	notes     []failoverNote

	limiter *limiter
}

func newGateway() http.Handler {
	g := &gateway{
		engines: strings.Split(env("ENGINES", "http://127.0.0.1:7000"), ","), reporter: env("REPORTER", "http://127.0.0.1:8000"),
		bots: env("BOTS", "http://127.0.0.1:7100"), autoMS: envInt("AUTO_FAILOVER_MS", 1500),
		band: float64(envInt("PRICE_BAND_PCT", 7)) / 100, maxQty: int64(envInt("MAX_QTY", 5000)),
		client: &http.Client{Timeout: 4 * time.Second}, fast: &http.Client{Timeout: 400 * time.Millisecond},
		limiter: newLimiter(float64(envInt("RATE_PER_ACCOUNT", 200)), float64(envInt("BURST_PER_ACCOUNT", 400))),
	}
	for _, u := range g.engines {
		g.views = append(g.views, &engineView{URL: u})
	}
	go g.arbiter()
	m := http.NewServeMux()
	m.HandleFunc("GET /api/healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	m.HandleFunc("GET /api/symbols", g.handleSymbols)
	m.HandleFunc("POST /api/orders", g.handleOrder)
	m.HandleFunc("DELETE /api/orders/{id}", g.handleCancel)
	m.HandleFunc("GET /api/accounts/{id}", g.proxyLeader(func(r *http.Request) string { return "/accounts/" + url.PathEscape(r.PathValue("id")) }))
	m.HandleFunc("GET /api/book/{sym}", g.proxyLeader(func(r *http.Request) string {
		return "/book/" + url.PathEscape(r.PathValue("sym")) + "?" + r.URL.RawQuery
	}))
	m.HandleFunc("GET /api/internal/events", g.proxyLeader(func(r *http.Request) string { return "/events?" + r.URL.RawQuery }))
	m.HandleFunc("GET /api/stream", g.handleStream)
	m.HandleFunc("GET /api/cluster", g.handleCluster)
	m.HandleFunc("POST /api/cluster/crash", g.handleCrash)
	m.HandleFunc("POST /api/cluster/switchover", g.handleSwitchover)
	m.HandleFunc("/api/history/", g.proxyTo(func() string { return g.reporter }, "/api"))
	m.HandleFunc("/api/lab/bots", g.proxyTo(func() string { return g.bots }, "/api/lab/bots", "/config"))
	m.HandleFunc("POST /api/lab/seed", g.handleSeed)
	m.HandleFunc("POST /api/lab/burst", g.handleBurst)
	m.HandleFunc("GET /api/lab/check", g.handleCheck)
	m.HandleFunc("POST /api/lab/reset", g.handleReset)
	return m
}

// ---- finding the primary ------------------------------------------------

func (g *gateway) arbiter() {
	for {
		g.poll()
		time.Sleep(300 * time.Millisecond)
	}
}

func (g *gateway) poll() {
	var wg sync.WaitGroup
	for _, v := range g.views {
		wg.Add(1)
		go func(v *engineView) {
			defer wg.Done()
			resp, err := g.fast.Get(v.URL + "/stats")
			if err != nil {
				g.mu.Lock()
				v.Up, v.misses = false, v.misses+1
				g.mu.Unlock()
				return
			}
			b, _ := io.ReadAll(resp.Body)
			resp.Body.Close()
			var s struct {
				Role    string `json:"role"`
				Epoch   int64  `json:"epoch"`
				Seq     int64  `json:"seq"`
				Name    string `json:"name"`
				Symbols map[string]struct {
					Last int64 `json:"last"`
					Bid  int64 `json:"bid"`
					Ask  int64 `json:"ask"`
				} `json:"symbols"`
			}
			if json.Unmarshal(b, &s) != nil {
				return
			}
			g.mu.Lock()
			v.Up, v.misses, v.Stats, v.Role, v.Epoch, v.Seq, v.Name, v.symbols = true, 0, b, s.Role, s.Epoch, s.Seq, s.Name, s.Symbols
			g.mu.Unlock()
		}(v)
	}
	wg.Wait()
	g.reconcile()
}

// reconcile picks the reachable primary with the highest epoch. A primary
// with a lower epoch (an old leader that came back) is told to follow. When
// no primary answers for autoMS, the most up-to-date standby is promoted.
func (g *gateway) reconcile() {
	g.mu.Lock()
	var best *engineView
	for _, v := range g.views {
		if v.Up && v.Role == "primary" && (best == nil || v.Epoch > best.Epoch) {
			best = v
		}
	}
	var stale []*engineView
	var promote *engineView
	if best != nil {
		if g.leader != best.URL && g.leader != "" {
			g.note(fmt.Sprintf("Máy chính mới: %s (epoch %d)", best.Name, best.Epoch))
		}
		g.leader, g.downSince = best.URL, time.Time{}
		for _, v := range g.views {
			if v != best && v.Up && v.Role == "primary" {
				stale = append(stale, v)
			}
		}
	} else {
		if g.downSince.IsZero() {
			g.downSince = time.Now()
			g.note("Không thấy máy chính nào trả lời")
		}
		if time.Since(g.downSince) > time.Duration(g.autoMS)*time.Millisecond {
			for _, v := range g.views {
				if v.Up && v.Role == "standby" && (promote == nil || v.Seq > promote.Seq) {
					promote = v
				}
			}
		}
		g.leader = ""
	}
	leaderURL, leaderEpoch := "", int64(0)
	if best != nil {
		leaderURL, leaderEpoch = best.URL, best.Epoch
	}
	g.mu.Unlock()
	for _, v := range stale {
		body, _ := json.Marshal(map[string]any{"leader": leaderURL, "epoch": leaderEpoch})
		if resp, err := g.fast.Post(v.URL+"/admin/follow", "application/json", bytes.NewReader(body)); err == nil {
			resp.Body.Close()
			g.mu.Lock()
			g.note(fmt.Sprintf("%s quay lại với epoch cũ %d, đã cho làm máy dự phòng", v.Name, v.Epoch))
			g.mu.Unlock()
		}
	}
	if promote != nil {
		if resp, err := g.fast.Post(promote.URL+"/admin/promote", "application/json", nil); err == nil {
			resp.Body.Close()
			g.mu.Lock()
			g.note(fmt.Sprintf("Đã nâng %s lên làm máy chính (seq %d)", promote.Name, promote.Seq))
			g.mu.Unlock()
		}
	}
}

func (g *gateway) note(s string) {
	log.Print(s)
	g.notes = append(g.notes, failoverNote{time.Now(), s})
	if len(g.notes) > 30 {
		g.notes = g.notes[len(g.notes)-30:]
	}
}

func (g *gateway) leaderURL() string {
	g.mu.RLock()
	defer g.mu.RUnlock()
	return g.leader
}

// refPrices returns, per symbol, the last trade price the primary reported.
func (g *gateway) refPrices() map[string]int64 {
	g.mu.RLock()
	defer g.mu.RUnlock()
	out := map[string]int64{}
	for _, s := range market.Symbols {
		out[s.Code] = s.Base
	}
	for _, v := range g.views {
		if v.URL == g.leader {
			for k, s := range v.symbols {
				if s.Last > 0 {
					out[k] = s.Last
				}
			}
		}
	}
	return out
}

// ---- order entry -------------------------------------------------------

type orderReq struct {
	Account  string `json:"account"`
	ClientID string `json:"client_id"`
	Symbol   string `json:"symbol"`
	Side     string `json:"side"`
	Type     string `json:"type"` // limit or market
	Price    int64  `json:"price"`
	Qty      int64  `json:"qty"`
	TIF      string `json:"tif"`
}

type orderResp struct {
	OrderID   int64          `json:"order_id,omitempty"`
	Status    string         `json:"status"`
	Reason    string         `json:"reason,omitempty"`
	Seq       int64          `json:"seq,omitempty"`
	Events    []market.Event `json:"events,omitempty"`
	Tries     int            `json:"tries"`
	LatencyUS int64          `json:"latency_us"`
	ClientID  string         `json:"client_id"`
	Price     int64          `json:"price,omitempty"`
}

type riskErr struct{ reason string }

func (e riskErr) Error() string { return e.reason }

func bandOf(ref, tick int64, pct float64) (lo, hi int64) {
	hi = int64(float64(ref)*(1+pct)) / tick * tick
	lo = (int64(float64(ref)*(1-pct)) + tick - 1) / tick * tick
	return
}

// check is the pre-trade risk layer. It only uses data the gateway already
// has, so it adds microseconds, and it keeps junk away from the sequencer.
func (g *gateway) check(o *orderReq) error {
	sym, ok := market.SymbolByCode(strings.ToUpper(o.Symbol))
	switch {
	case o.Account == "":
		return riskErr{"thiếu tài khoản"}
	case !ok:
		return riskErr{"mã chứng khoán không có"}
	case o.Side != "buy" && o.Side != "sell":
		return riskErr{"side phải là buy hoặc sell"}
	case o.Qty <= 0 || o.Qty > g.maxQty:
		return riskErr{fmt.Sprintf("khối lượng phải từ 1 đến %d", g.maxQty)}
	case !g.limiter.allow(o.Account):
		return riskErr{"gửi lệnh quá nhanh (giới hạn theo tài khoản)"}
	}
	o.Symbol = sym.Code
	lo, hi := bandOf(sym.Base, sym.Tick, g.band)
	if o.Type == "market" {
		// A market order becomes an IOC limit at the edge of the price band,
		// so it can never trade at an absurd price on a thin book.
		o.TIF = "ioc"
		o.Price = hi
		if o.Side == "sell" {
			o.Price = lo
		}
		return nil
	}
	switch {
	case o.Price%sym.Tick != 0:
		return riskErr{fmt.Sprintf("giá phải là bội số của bước giá %d", sym.Tick)}
	case o.Price < lo || o.Price > hi:
		return riskErr{fmt.Sprintf("giá ngoài biên độ ±%.0f%%: từ %d đến %d", g.band*100, lo, hi)}
	case o.TIF != "" && o.TIF != "gtc" && o.TIF != "ioc":
		return riskErr{"tif phải là gtc hoặc ioc"}
	}
	return nil
}

func newID() string {
	b := make([]byte, 8)
	_, _ = rand.Read(b)
	return hex.EncodeToString(b)
}

// submit sends one command to the primary. A client id makes retries safe:
// if the first try did reach the journal, the engine answers "duplicate"
// with the same order id instead of placing a second order.
func (g *gateway) submit(ctx context.Context, c market.Cmd) (orderResp, error) {
	body, _ := json.Marshal(c)
	start := time.Now()
	var lastErr error
	for try := 1; try <= 12; try++ {
		leader := g.leaderURL()
		if leader != "" {
			req, _ := http.NewRequestWithContext(ctx, "POST", leader+"/cmd", bytes.NewReader(body))
			req.Header.Set("content-type", "application/json")
			resp, err := g.client.Do(req)
			if err == nil {
				var res struct {
					Seq    int64          `json:"seq"`
					Events []market.Event `json:"events"`
				}
				code := resp.StatusCode
				_ = json.NewDecoder(resp.Body).Decode(&res)
				resp.Body.Close()
				if code == 200 {
					out := summarize(res.Events)
					out.Seq, out.Events, out.Tries, out.ClientID = res.Seq, res.Events, try, c.ClientID
					out.LatencyUS = time.Since(start).Microseconds()
					return out, nil
				}
				lastErr = fmt.Errorf("engine answered %d", code)
				if code == 421 {
					go g.poll()
				}
			} else {
				lastErr = err
			}
		} else {
			lastErr = errors.New("chưa có máy chính")
		}
		select {
		case <-ctx.Done():
			return orderResp{}, ctx.Err()
		case <-time.After(300 * time.Millisecond):
		}
	}
	return orderResp{}, lastErr
}

func summarize(evs []market.Event) orderResp {
	r := orderResp{Status: "unknown"}
	for _, e := range evs {
		switch e.Type {
		case "accepted":
			r.OrderID, r.Status, r.Price = e.OrderID, "resting", e.Price
		case "trade":
			r.Status = "partially_filled"
		case "filled":
			if e.OrderID == r.OrderID {
				r.Status = "filled"
			}
		case "canceled":
			if e.OrderID == r.OrderID || r.OrderID == 0 {
				if r.Status == "partially_filled" {
					r.Status = "partially_filled_rest_canceled"
				} else {
					r.Status = "canceled"
				}
				r.Reason = e.Reason
			}
		case "rejected":
			r.Status, r.Reason, r.OrderID = "rejected", e.Reason, e.OrderID
		case "duplicate":
			r.Status, r.OrderID = "duplicate", e.OrderID
		case "funded":
			r.Status = "funded"
		}
	}
	return r
}

func (g *gateway) place(ctx context.Context, o orderReq) (orderResp, int, error) {
	if err := g.check(&o); err != nil {
		return orderResp{Status: "rejected", Reason: err.Error()}, 400, nil
	}
	if o.ClientID == "" {
		o.ClientID = newID()
	}
	res, err := g.submit(ctx, market.Cmd{Type: "new", Account: o.Account, ClientID: o.ClientID, Symbol: o.Symbol,
		Side: o.Side, Price: o.Price, Qty: o.Qty, TIF: o.TIF})
	if err != nil {
		return orderResp{Status: "error", Reason: err.Error(), ClientID: o.ClientID}, 503, err
	}
	return res, 200, nil
}

func (g *gateway) handleOrder(w http.ResponseWriter, r *http.Request) {
	var o orderReq
	if err := json.NewDecoder(r.Body).Decode(&o); err != nil {
		writeJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	res, code, _ := g.place(r.Context(), o)
	writeJSON(w, code, res)
}

func (g *gateway) handleCancel(w http.ResponseWriter, r *http.Request) {
	id, _ := strconv.ParseInt(r.PathValue("id"), 10, 64)
	acct := r.URL.Query().Get("account")
	if id <= 0 || acct == "" {
		writeJSON(w, 400, map[string]string{"error": "order id and ?account= required"})
		return
	}
	res, err := g.submit(r.Context(), market.Cmd{Type: "cancel", Account: acct, OrderID: id})
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, 200, res)
}

func (g *gateway) handleSymbols(w http.ResponseWriter, r *http.Request) {
	type row struct {
		market.Symbol
		Lo   int64 `json:"band_lo"`
		Hi   int64 `json:"band_hi"`
		Last int64 `json:"last"`
		Bid  int64 `json:"bid"`
		Ask  int64 `json:"ask"`
	}
	ref := g.refPrices()
	g.mu.RLock()
	var lv *engineView
	for _, v := range g.views {
		if v.URL == g.leader {
			lv = v
		}
	}
	out := []row{}
	for _, s := range market.Symbols {
		lo, hi := bandOf(s.Base, s.Tick, g.band)
		rw := row{Symbol: s, Lo: lo, Hi: hi, Last: ref[s.Code]}
		if lv != nil {
			rw.Bid, rw.Ask = lv.symbols[s.Code].Bid, lv.symbols[s.Code].Ask
		}
		out = append(out, rw)
	}
	g.mu.RUnlock()
	writeJSON(w, 200, out)
}

// ---- proxies -------------------------------------------------------------

func (g *gateway) proxyLeader(path func(*http.Request) string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		leader := g.leaderURL()
		if leader == "" {
			writeJSON(w, 503, map[string]string{"error": "chưa có máy chính"})
			return
		}
		ctx, cancel := context.WithTimeout(r.Context(), 5*time.Second)
		defer cancel()
		req, _ := http.NewRequestWithContext(ctx, "GET", leader+path(r), nil)
		resp, err := g.client.Do(req)
		if err != nil {
			writeJSON(w, 503, map[string]string{"error": err.Error()})
			return
		}
		defer resp.Body.Close()
		w.Header().Set("content-type", "application/json")
		w.WriteHeader(resp.StatusCode)
		_, _ = io.Copy(w, resp.Body)
	}
}

func (g *gateway) proxyTo(base func() string, strip string, replace ...string) http.HandlerFunc {
	return func(w http.ResponseWriter, r *http.Request) {
		target, _ := url.Parse(base())
		p := &httputil.ReverseProxy{Rewrite: func(pr *httputil.ProxyRequest) {
			pr.SetURL(target)
			newPath := strings.TrimPrefix(r.URL.Path, strip)
			if len(replace) > 0 {
				newPath = replace[0] + newPath
			}
			pr.Out.URL.Path = strings.TrimSuffix(target.Path, "/") + newPath
			pr.Out.URL.RawPath = ""
		}, ErrorHandler: func(w http.ResponseWriter, r *http.Request, err error) {
			writeJSON(w, 502, map[string]string{"error": err.Error()})
		}}
		p.ServeHTTP(w, r)
	}
}

// handleStream relays the primary's market data stream. When the primary
// changes, the stream ends and the browser's EventSource reconnects here.
func (g *gateway) handleStream(w http.ResponseWriter, r *http.Request) {
	leader := g.leaderURL()
	if leader == "" {
		http.Error(w, "no primary", 503)
		return
	}
	target, _ := url.Parse(leader)
	p := &httputil.ReverseProxy{Rewrite: func(pr *httputil.ProxyRequest) {
		pr.SetURL(target)
		pr.Out.URL.Path = "/stream"
	}, FlushInterval: -1}
	p.ServeHTTP(w, r)
}

func (g *gateway) handleCluster(w http.ResponseWriter, r *http.Request) {
	g.mu.RLock()
	defer g.mu.RUnlock()
	type nodeOut struct {
		URL   string          `json:"url"`
		Up    bool            `json:"up"`
		Stats json.RawMessage `json:"stats,omitempty"`
	}
	nodes := []nodeOut{}
	for _, v := range g.views {
		n := nodeOut{URL: v.URL, Up: v.Up}
		if v.Up {
			n.Stats = v.Stats
		}
		nodes = append(nodes, n)
	}
	writeJSON(w, 200, map[string]any{"leader": g.leader, "nodes": nodes, "notes": g.notes, "auto_failover_ms": g.autoMS})
}

func (g *gateway) nodeURL(name string) string {
	g.mu.RLock()
	defer g.mu.RUnlock()
	for _, v := range g.views {
		if v.Name == name || v.URL == name {
			return v.URL
		}
	}
	return ""
}

func (g *gateway) handleCrash(w http.ResponseWriter, r *http.Request) {
	u := g.nodeURL(r.URL.Query().Get("node"))
	if u == "" {
		u = g.leaderURL()
	}
	if u == "" {
		writeJSON(w, 404, map[string]string{"error": "no such node"})
		return
	}
	resp, err := g.fast.Post(u+"/admin/crash?down_ms="+url.QueryEscape(r.URL.Query().Get("down_ms")), "application/json", nil)
	if err != nil {
		writeJSON(w, 502, map[string]string{"error": err.Error()})
		return
	}
	resp.Body.Close()
	g.mu.Lock()
	g.note("Thí nghiệm: cho " + u + " sập" + map[bool]string{true: " " + r.URL.Query().Get("down_ms") + " ms", false: ""}[r.URL.Query().Get("down_ms") != ""])
	g.mu.Unlock()
	writeJSON(w, 200, map[string]string{"crashed": u})
}

// handleSwitchover is a planned hand-over: promote the standby; the arbiter
// then sees two primaries and demotes the one with the older epoch.
func (g *gateway) handleSwitchover(w http.ResponseWriter, r *http.Request) {
	g.mu.RLock()
	var target *engineView
	for _, v := range g.views {
		if v.Up && v.Role == "standby" {
			target = v
		}
	}
	g.mu.RUnlock()
	if target == nil {
		writeJSON(w, 409, map[string]string{"error": "không có máy dự phòng nào đang chạy"})
		return
	}
	resp, err := g.fast.Post(target.URL+"/admin/promote", "application/json", nil)
	if err != nil {
		writeJSON(w, 502, map[string]string{"error": err.Error()})
		return
	}
	resp.Body.Close()
	g.mu.Lock()
	g.note("Chuyển giao có kế hoạch: nâng " + target.Name)
	g.mu.Unlock()
	g.poll()
	writeJSON(w, 200, map[string]string{"promoted": target.Name})
}

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

// ---- per-account rate limit (token bucket) ------------------------------

type bucket struct {
	tokens float64
	at     time.Time
}

type limiter struct {
	mu    sync.Mutex
	rate  float64
	burst float64
	b     map[string]*bucket
}

func newLimiter(rate, burst float64) *limiter {
	return &limiter{rate: rate, burst: burst, b: map[string]*bucket{}}
}

func (l *limiter) allow(k string) bool {
	l.mu.Lock()
	defer l.mu.Unlock()
	now := time.Now()
	b := l.b[k]
	if b == nil {
		b = &bucket{tokens: l.burst, at: now}
		l.b[k] = b
	}
	b.tokens = min(l.burst, b.tokens+now.Sub(b.at).Seconds()*l.rate)
	b.at = now
	if b.tokens < 1 {
		return false
	}
	b.tokens--
	return true
}
