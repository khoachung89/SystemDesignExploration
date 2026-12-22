package node

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch13/engine/internal/journal"
	"github.com/khoachung89/systemdesignexploration/vol2/ch13/engine/internal/market"
)

func writeJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}

func qint(r *http.Request, k string, def int64) int64 {
	if v, err := strconv.ParseInt(r.URL.Query().Get(k), 10, 64); err == nil {
		return v
	}
	return def
}

func (n *Node) Handler() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	m.HandleFunc("POST /cmd", n.handleCmd)
	m.HandleFunc("GET /journal", n.handleJournal)
	m.HandleFunc("GET /events", n.handleEvents)
	m.HandleFunc("GET /book/{sym}", n.handleBook)
	m.HandleFunc("GET /accounts/{id}", n.handleAccount)
	m.HandleFunc("GET /stats", n.handleStats)
	m.HandleFunc("GET /verify", n.handleVerify)
	m.HandleFunc("GET /stream", n.handleStream)
	m.HandleFunc("POST /admin/promote", func(w http.ResponseWriter, r *http.Request) {
		ep, _ := n.Promote(qint(r, "min_epoch", 0))
		writeJSON(w, 200, map[string]any{"role": "primary", "epoch": ep})
	})
	m.HandleFunc("POST /admin/follow", func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			Leader string `json:"leader"`
			Epoch  int64  `json:"epoch"`
		}
		if json.NewDecoder(r.Body).Decode(&body) != nil || body.Leader == "" {
			writeJSON(w, 400, map[string]string{"error": "leader and epoch required"})
			return
		}
		if err := n.Follow(body.Leader, body.Epoch); err != nil {
			writeJSON(w, 409, map[string]string{"error": err.Error()})
			return
		}
		writeJSON(w, 200, map[string]any{"role": "standby", "leader": body.Leader})
	})
	m.HandleFunc("POST /admin/reset", func(w http.ResponseWriter, r *http.Request) {
		n.Reset()
		writeJSON(w, 200, map[string]string{"ok": "reset"})
	})
	m.HandleFunc("POST /admin/crash", func(w http.ResponseWriter, r *http.Request) {
		// down_ms keeps the process from coming back for a while after the
		// restart, like a machine that needs a few seconds to reboot.
		if ms := qint(r, "down_ms", 0); ms > 0 {
			until := time.Now().Add(time.Duration(ms) * time.Millisecond).UnixNano()
			_ = os.WriteFile(filepath.Join(n.cfg.DataDir, "down_until"), []byte(strconv.FormatInt(until, 10)), 0o644)
		}
		writeJSON(w, 200, map[string]string{"ok": "crashing"})
		go func() { time.Sleep(50 * time.Millisecond); os.Exit(3) }()
	})
	return m
}

func (n *Node) handleCmd(w http.ResponseWriter, r *http.Request) {
	var c market.Cmd
	if err := json.NewDecoder(r.Body).Decode(&c); err != nil {
		writeJSON(w, 400, map[string]string{"error": err.Error()})
		return
	}
	ctx, cancel := context.WithTimeout(r.Context(), 3*time.Second)
	defer cancel()
	res, err := n.Submit(ctx, c)
	if errors.Is(err, ErrNotPrimary) {
		n.mu.RLock()
		leader := n.leader
		n.mu.RUnlock()
		writeJSON(w, 421, map[string]string{"error": "not the primary", "leader": leader})
		return
	}
	if err != nil {
		writeJSON(w, 503, map[string]string{"error": err.Error()})
		return
	}
	writeJSON(w, 200, res)
}

// waitFor blocks until something new is applied, the wait runs out or the
// client goes away. It returns the channel generation it waited on.
func (n *Node) waitFor(r *http.Request, ready func() bool, wait time.Duration) {
	deadline := time.After(wait)
	for {
		n.mu.RLock()
		ok, ch := ready(), n.notify
		n.mu.RUnlock()
		if ok {
			return
		}
		select {
		case <-ch:
		case <-deadline:
			return
		case <-r.Context().Done():
			return
		}
	}
}

func (n *Node) handleJournal(w http.ResponseWriter, r *http.Request) {
	after, limit := qint(r, "after", 0), qint(r, "limit", 2000)
	wait := time.Duration(qint(r, "wait", 0)) * time.Millisecond
	if r.Header.Get("X-Standby") != "" {
		n.mu.RLock()
		primary := n.role == "primary"
		n.mu.RUnlock()
		if primary {
			n.replSeq.Store(after)
			n.replLastPoll.Store(time.Now().UnixNano())
		}
	}
	n.mu.RLock()
	last := int64(len(n.entries))
	n.mu.RUnlock()
	if after > last {
		writeJSON(w, 409, map[string]any{"error": "you are ahead of me", "last": last})
		return
	}
	n.waitFor(r, func() bool { return int64(len(n.entries)) > after }, wait)
	n.mu.RLock()
	last = int64(len(n.entries))
	end := min(last, after+limit)
	page := journalPage{Epoch: n.epoch, Last: last, Entries: []journal.Entry{}}
	if after < end {
		page.Entries = append(page.Entries, n.entries[after:end]...)
	}
	n.mu.RUnlock()
	writeJSON(w, 200, page)
}

func (n *Node) handleEvents(w http.ResponseWriter, r *http.Request) {
	after, limit := qint(r, "after", 0), qint(r, "limit", 2000)
	wait := time.Duration(qint(r, "wait", 0)) * time.Millisecond
	n.mu.RLock()
	head := n.state.ESeq
	n.mu.RUnlock()
	if after > head {
		writeJSON(w, 409, map[string]any{"error": "you are ahead of me", "eseq": head})
		return
	}
	n.waitFor(r, func() bool { return n.state.ESeq > after }, wait)
	n.mu.RLock()
	defer n.mu.RUnlock()
	if after < n.evBase {
		writeJSON(w, 410, map[string]any{"error": "events this old are no longer in memory", "oldest": n.evBase + 1})
		return
	}
	start := after - n.evBase
	end := min(int64(len(n.events)), start+limit)
	out := []market.Event{}
	if start < end {
		out = append(out, n.events[start:end]...)
	}
	writeJSON(w, 200, map[string]any{"head": n.state.ESeq, "events": out})
}

func (n *Node) handleBook(w http.ResponseWriter, r *http.Request) {
	sym := strings.ToUpper(r.PathValue("sym"))
	n.mu.RLock()
	defer n.mu.RUnlock()
	b, ok := n.state.Books[sym]
	if !ok {
		writeJSON(w, 404, map[string]string{"error": "unknown symbol"})
		return
	}
	bids, asks := b.Depth(int(qint(r, "depth", 10)))
	writeJSON(w, 200, map[string]any{"symbol": sym, "seq": n.state.Seq, "bids": bids, "asks": asks, "stats": n.state.Stats[sym]})
}

func (n *Node) handleAccount(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	n.mu.RLock()
	defer n.mu.RUnlock()
	a, ok := n.state.Accounts[id]
	if !ok {
		writeJSON(w, 404, map[string]string{"error": "no such account"})
		return
	}
	writeJSON(w, 200, map[string]any{"account": a, "open": n.state.OpenOrders(id)})
}

type SymSummary struct {
	market.SymStats
	Bid  int64 `json:"bid"`
	Ask  int64 `json:"ask"`
	Base int64 `json:"base"`
}

func (n *Node) handleStats(w http.ResponseWriter, r *http.Request) {
	n.mu.RLock()
	syms := map[string]SymSummary{}
	for _, s := range market.Symbols {
		bid, ask := n.state.Books[s.Code].Best()
		syms[s.Code] = SymSummary{*n.state.Stats[s.Code], bid, ask, s.Base}
	}
	out := map[string]any{
		"name": n.cfg.Name, "role": n.role, "epoch": n.epoch, "leader": n.leader,
		"seq": n.state.Seq, "eseq": n.state.ESeq, "open_orders": len(n.state.Open), "accounts": len(n.state.Accounts),
		"follow_error": n.followErr, "symbols": syms, "journal": n.jr.Stats(),
		"replay_ms": n.replayMS, "replayed": n.replayed, "uptime_s": int(time.Since(n.startedAt).Seconds()),
	}
	if n.role == "primary" {
		age := time.Since(time.Unix(0, n.replLastPoll.Load()))
		out["standby"] = map[string]any{
			"connected": age < 2*time.Second, "acked_seq": n.replSeq.Load(), "last_poll_ms": age.Milliseconds(),
			"waits": n.replWaits.Load(), "timeouts": n.replTimeouts.Load(),
		}
	}
	n.mu.RUnlock()
	writeJSON(w, 200, out)
}

func (n *Node) handleVerify(w http.ResponseWriter, r *http.Request) {
	n.mu.RLock()
	defer n.mu.RUnlock()
	writeJSON(w, 200, map[string]any{"name": n.cfg.Name, "role": n.role, "seq": n.state.Seq, "eseq": n.state.ESeq,
		"digest": n.state.Digest(), "checks": n.state.Check()})
}

// handleStream sends market data as Server-Sent Events: a depth snapshot of
// each symbol that changed, plus every trade since the last push, at most
// ten times a second. Readers never touch the matching path's lock for long.
func (n *Node) handleStream(w http.ResponseWriter, r *http.Request) {
	fl, ok := w.(http.Flusher)
	if !ok {
		http.Error(w, "streaming unsupported", 500)
		return
	}
	w.Header().Set("content-type", "text/event-stream")
	w.Header().Set("cache-control", "no-cache")
	w.Header().Set("x-accel-buffering", "no")
	depth := int(qint(r, "depth", 10))
	n.mu.RLock()
	cursor := n.state.ESeq
	n.mu.RUnlock()
	tick := time.NewTicker(100 * time.Millisecond)
	defer tick.Stop()
	first := true
	for {
		n.mu.RLock()
		var trades []market.Event
		changed := map[string]bool{}
		if cursor > n.state.ESeq { // node was reset under us
			cursor = 0
			first = true
		}
		start := max(cursor, n.evBase) - n.evBase
		for _, e := range n.events[start:] {
			if e.Type == "trade" {
				trades = append(trades, e)
			}
			if e.Symbol != "" {
				changed[e.Symbol] = true
			}
		}
		cursor = n.state.ESeq
		books := map[string]any{}
		for _, s := range market.Symbols {
			if first || changed[s.Code] {
				bids, asks := n.state.Books[s.Code].Depth(depth)
				books[s.Code] = map[string]any{"bids": bids, "asks": asks, "stats": n.state.Stats[s.Code]}
			}
		}
		if len(trades) > 200 {
			trades = trades[len(trades)-200:]
		}
		msg := map[string]any{"seq": n.state.Seq, "role": n.role, "books": books, "trades": trades}
		n.mu.RUnlock()
		if first || len(books) > 0 || len(trades) > 0 {
			b, _ := json.Marshal(msg)
			if _, err := fmt.Fprintf(w, "event: md\ndata: %s\n\n", b); err != nil {
				return
			}
			fl.Flush()
			first = false
		}
		select {
		case <-r.Context().Done():
			return
		case <-tick.C:
		}
	}
}
