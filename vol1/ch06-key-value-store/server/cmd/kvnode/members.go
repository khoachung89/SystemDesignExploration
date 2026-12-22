package main

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/rand/v2"
	"net/http"
	"slices"
	"strings"
	"sync"
	"time"
)

// Member is one entry of the gossip table.
type Member struct {
	Name      string    `json:"name"`
	URL       string    `json:"url"`
	Heartbeat uint64    `json:"heartbeat"`
	SeenAt    time.Time `json:"-"` // local time we last saw the heartbeat go up
}

type MemberView struct {
	Name      string `json:"name"`
	Heartbeat uint64 `json:"heartbeat"`
	Alive     bool   `json:"alive"`
	AgeMs     int64  `json:"age_ms"`
}

var errBlocked = errors.New("link blocked (simulated partition)")
var errDown = errors.New("node is down (simulated crash)")

// Node holds everything one process knows.
type Node struct {
	name      string
	mu        sync.RWMutex
	members   map[string]*Member
	failAfter time.Duration
	blocked   map[string]bool // peers we cannot talk to (partition simulation)
	down      bool            // simulated crash: refuse everything but /admin

	client *http.Client
	events *EventLog
}

// parseSeeds reads "node-1=http://node-1:7000,node-2=...".
func parseSeeds(s string) (map[string]string, []string, error) {
	urls := map[string]string{}
	var names []string
	for part := range strings.SplitSeq(s, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		name, url, ok := strings.Cut(part, "=")
		if !ok {
			return nil, nil, fmt.Errorf("bad seed %q", part)
		}
		urls[name] = strings.TrimRight(url, "/")
		names = append(names, name)
	}
	slices.Sort(names)
	return urls, names, nil
}

func (n *Node) alive(name string) bool {
	if name == n.name {
		return !n.isDown()
	}
	n.mu.RLock()
	defer n.mu.RUnlock()
	m, ok := n.members[name]
	return ok && !n.blocked[name] && time.Since(m.SeenAt) < n.failAfter
}

func (n *Node) isDown() bool {
	n.mu.RLock()
	defer n.mu.RUnlock()
	return n.down
}

func (n *Node) url(name string) string {
	n.mu.RLock()
	defer n.mu.RUnlock()
	if m, ok := n.members[name]; ok {
		return m.URL
	}
	return ""
}

func (n *Node) View() []MemberView {
	n.mu.RLock()
	defer n.mu.RUnlock()
	var out []MemberView
	for _, m := range n.members {
		alive := m.Name == n.name && !n.down ||
			m.Name != n.name && !n.blocked[m.Name] && time.Since(m.SeenAt) < n.failAfter
		out = append(out, MemberView{m.Name, m.Heartbeat, alive, time.Since(m.SeenAt).Milliseconds()})
	}
	slices.SortFunc(out, func(a, b MemberView) int { return strings.Compare(a.Name, b.Name) })
	return out
}

// GossipLoop: every interval, bump our heartbeat and swap tables with two random peers.
// A peer whose heartbeat has not risen for failAfter is treated as down. No central
// health checker is needed, and the news spreads like a rumour, in O(log N) rounds.
func (n *Node) GossipLoop(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	seen := map[string]bool{} // last liveness verdict per peer, to log changes only
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		if n.isDown() {
			continue
		}
		for _, m := range n.View() {
			was, known := seen[m.Name]
			if m.Name != n.name && known && was != m.Alive {
				if m.Alive {
					n.events.Add("gossip", "%s is back: its heartbeat moves again", m.Name)
				} else {
					n.events.Add("gossip", "%s looks dead: no new heartbeat for %d ms", m.Name, m.AgeMs)
				}
			}
			seen[m.Name] = m.Alive
		}
		n.mu.Lock()
		me := n.members[n.name]
		me.Heartbeat++
		me.SeenAt = time.Now()
		peers := make([]string, 0, len(n.members))
		for name := range n.members {
			if name != n.name {
				peers = append(peers, name)
			}
		}
		n.mu.Unlock()
		rand.Shuffle(len(peers), func(i, j int) { peers[i], peers[j] = peers[j], peers[i] })
		for _, p := range peers[:min(2, len(peers))] {
			var theirs []Member
			if err := n.call(ctx, p, http.MethodPost, "/internal/gossip", n.table(), &theirs); err == nil {
				n.mergeTable(theirs)
			}
		}
	}
}

func (n *Node) table() []Member {
	n.mu.RLock()
	defer n.mu.RUnlock()
	out := make([]Member, 0, len(n.members))
	for _, m := range n.members {
		out = append(out, *m)
	}
	return out
}

func (n *Node) mergeTable(in []Member) {
	n.mu.Lock()
	defer n.mu.Unlock()
	for _, m := range in {
		cur, ok := n.members[m.Name]
		if !ok || m.Name == n.name {
			continue // membership is static; we only learn liveness
		}
		if m.Heartbeat > cur.Heartbeat {
			cur.Heartbeat = m.Heartbeat
			cur.SeenAt = time.Now()
		}
	}
}

// call sends a JSON request to a peer, honouring simulated partitions.
func (n *Node) call(ctx context.Context, peer, method, path string, in, out any) error {
	if n.isDown() {
		return errDown
	}
	n.mu.RLock()
	blocked := n.blocked[peer]
	n.mu.RUnlock()
	if blocked {
		return errBlocked
	}
	base := n.url(peer)
	if base == "" {
		return fmt.Errorf("unknown peer %s", peer)
	}
	var body io.Reader
	if in != nil {
		b, _ := json.Marshal(in)
		body = bytes.NewReader(b)
	}
	req, err := http.NewRequestWithContext(ctx, method, base+path, body)
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-From", n.name)
	resp, err := n.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		b, _ := io.ReadAll(io.LimitReader(resp.Body, 300))
		return fmt.Errorf("%s %s: HTTP %d %s", peer, path, resp.StatusCode, strings.TrimSpace(string(b)))
	}
	if out != nil {
		return json.NewDecoder(resp.Body).Decode(out)
	}
	return nil
}

// ---- event log shown in the UI ----

type Event struct {
	At   time.Time `json:"at"`
	Kind string    `json:"kind"`
	Text string    `json:"text"`
}

type EventLog struct {
	mu  sync.Mutex
	buf []Event
}

func (l *EventLog) Add(kind, format string, args ...any) {
	e := Event{time.Now().UTC(), kind, fmt.Sprintf(format, args...)}
	slog.Info(e.Text, "kind", kind)
	l.mu.Lock()
	l.buf = append(l.buf, e)
	if len(l.buf) > 200 {
		l.buf = l.buf[len(l.buf)-200:]
	}
	l.mu.Unlock()
}

func (l *EventLog) List() []Event {
	l.mu.Lock()
	defer l.mu.Unlock()
	out := slices.Clone(l.buf)
	if out == nil {
		out = []Event{}
	}
	return out
}
