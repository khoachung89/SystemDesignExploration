package main

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol1/ch05-consistent-hashing/server/internal/ring"
	"github.com/khoachung89/systemdesignexploration/vol1/ch05-consistent-hashing/server/internal/store"
)

// Node is a cache node the router knows about. Only nodes with InRing=true own keys.
type Node struct {
	Name    string `json:"name"`
	URL     string `json:"url"`
	Weight  int    `json:"weight"`
	InRing  bool   `json:"in_ring"`
	Up      bool   `json:"up"`
	Fails   int    `json:"-"`
	LastErr string `json:"last_error,omitempty"`
}

type Cluster struct {
	mu       sync.RWMutex
	nodes    map[string]*Node
	ring     *ring.Ring // replaced, never mutated in place, so readers can hold it without a lock
	replicas int

	changeMu sync.Mutex // one membership change / rebalance at a time
	last     *RebalanceReport
	client   *http.Client
	evict    bool
	mode     string // "static" (NODES env + admin API) or "discovery" (Kubernetes headless Service)
}

func NewCluster(vnodes, replicas int, evict bool) *Cluster {
	return &Cluster{
		nodes:    map[string]*Node{},
		ring:     ring.New(vnodes),
		replicas: max(replicas, 1),
		client:   &http.Client{Timeout: 2 * time.Second},
		evict:    evict,
		mode:     "static",
	}
}

// parseNodes reads "node-1=http://node-1:8081,node-2=http://node-2:8081".
// An optional ":weight" suffix on the name sets the weight, e.g. "big:3=http://...".
func parseNodes(s string) ([]Node, error) {
	var out []Node
	for part := range strings.SplitSeq(s, ",") {
		part = strings.TrimSpace(part)
		if part == "" {
			continue
		}
		name, url, ok := strings.Cut(part, "=")
		if !ok {
			return nil, fmt.Errorf("bad node %q, want name=url", part)
		}
		weight := 1
		if n, w, ok := strings.Cut(name, ":"); ok {
			name = n
			if weight, _ = strconv.Atoi(w); weight < 1 {
				weight = 1
			}
		}
		out = append(out, Node{Name: name, URL: strings.TrimRight(url, "/"), Weight: weight})
	}
	return out, nil
}

func (c *Cluster) Ring() *ring.Ring {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.ring
}

func (c *Cluster) Replicas() int { return c.replicas }

func (c *Cluster) node(name string) (Node, bool) {
	c.mu.RLock()
	defer c.mu.RUnlock()
	n, ok := c.nodes[name]
	if !ok {
		return Node{}, false
	}
	return *n, true
}

func (c *Cluster) Snapshot() []Node {
	c.mu.RLock()
	defer c.mu.RUnlock()
	out := make([]Node, 0, len(c.nodes))
	for _, n := range c.nodes {
		out = append(out, *n)
	}
	slices.SortFunc(out, func(a, b Node) int { return strings.Compare(a.Name, b.Name) })
	return out
}

// Know registers a node without putting it on the ring (a spare the UI can add).
func (c *Cluster) Know(n Node) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if cur, ok := c.nodes[n.Name]; ok {
		cur.URL = n.URL
		return
	}
	n.Up = true
	c.nodes[n.Name] = &n
}

// Join puts a node on the ring (or changes its weight) and rebalances.
func (c *Cluster) Join(ctx context.Context, name, url string, weight int, reason string) (*RebalanceReport, error) {
	c.changeMu.Lock()
	defer c.changeMu.Unlock()
	c.mu.Lock()
	n, ok := c.nodes[name]
	if !ok {
		if url == "" {
			c.mu.Unlock()
			return nil, fmt.Errorf("unknown node %q: give its url", name)
		}
		n = &Node{Name: name, URL: url, Up: true}
		c.nodes[name] = n
	}
	if url != "" {
		n.URL = strings.TrimRight(url, "/")
	}
	if weight < 1 {
		weight = max(n.Weight, 1)
	}
	if n.InRing && n.Weight == weight {
		c.mu.Unlock()
		return nil, fmt.Errorf("%s is already on the ring with weight %d", name, weight)
	}
	n.Weight, n.InRing = weight, true
	prev := c.ring
	next := prev.Clone()
	next.Add(name, weight)
	c.ring = next
	c.mu.Unlock()
	slog.Info("node joined", "node", name, "weight", weight, "reason", reason)
	return c.rebalanceLocked(ctx, prev, reason), nil
}

// Leave takes a node off the ring. If it is still up, its keys are copied to
// their new owners before being deleted from it (a graceful drain).
func (c *Cluster) Leave(ctx context.Context, name, reason string) (*RebalanceReport, error) {
	c.changeMu.Lock()
	defer c.changeMu.Unlock()
	c.mu.Lock()
	n, ok := c.nodes[name]
	if !ok || !n.InRing {
		c.mu.Unlock()
		return nil, fmt.Errorf("%s is not on the ring", name)
	}
	if len(c.ring.Nodes()) == 1 {
		c.mu.Unlock()
		return nil, fmt.Errorf("%s is the last node; keep at least one", name)
	}
	n.InRing = false
	prev := c.ring
	next := prev.Clone()
	next.Remove(name)
	c.ring = next
	c.mu.Unlock()
	slog.Info("node left", "node", name, "reason", reason)
	return c.rebalanceLocked(ctx, prev, reason), nil
}

func (c *Cluster) Rebalance(ctx context.Context, reason string) *RebalanceReport {
	c.changeMu.Lock()
	defer c.changeMu.Unlock()
	return c.rebalanceLocked(ctx, nil, reason)
}

func (c *Cluster) LastRebalance() *RebalanceReport {
	c.mu.RLock()
	defer c.mu.RUnlock()
	return c.last
}

// ---- talking to cache nodes ----

func (c *Cluster) url(name string) (string, bool) {
	n, ok := c.node(name)
	return n.URL, ok && n.Up
}

func (c *Cluster) getItem(ctx context.Context, name, key string) (store.Item, int, error) {
	base, ok := c.url(name)
	if !ok {
		return store.Item{}, 0, fmt.Errorf("%s is down", name)
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/kv/"+pathEscape(key), nil)
	resp, err := c.client.Do(req)
	if err != nil {
		return store.Item{}, 0, err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return store.Item{}, resp.StatusCode, nil
	}
	var body struct {
		Value   string `json:"value"`
		Version int64  `json:"version"`
	}
	if err := json.NewDecoder(resp.Body).Decode(&body); err != nil {
		return store.Item{}, 0, err
	}
	return store.Item{Value: []byte(body.Value), Version: body.Version}, 200, nil
}

func (c *Cluster) putItem(ctx context.Context, name, key string, it store.Item) error {
	base, ok := c.url(name)
	if !ok {
		return fmt.Errorf("%s is down", name)
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodPut,
		fmt.Sprintf("%s/kv/%s?version=%d", base, pathEscape(key), it.Version), strings.NewReader(string(it.Value)))
	return c.expectOK(req)
}

func (c *Cluster) deleteItem(ctx context.Context, name, key string, version int64) error {
	base, ok := c.url(name)
	if !ok {
		return fmt.Errorf("%s is down", name)
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodDelete,
		fmt.Sprintf("%s/kv/%s?version=%d", base, pathEscape(key), version), nil)
	return c.expectOK(req)
}

func (c *Cluster) listKeys(ctx context.Context, name string) ([]store.KeyVersion, error) {
	var out []store.KeyVersion
	return out, c.getJSON(ctx, name, "/keys", &out)
}

func (c *Cluster) getJSON(ctx context.Context, name, path string, v any) error {
	base, ok := c.url(name)
	if !ok {
		return fmt.Errorf("%s is down", name)
	}
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+path, nil)
	resp, err := c.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("%s%s: HTTP %d", name, path, resp.StatusCode)
	}
	return json.NewDecoder(resp.Body).Decode(v)
}

func (c *Cluster) expectOK(req *http.Request) error {
	resp, err := c.client.Do(req)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	_, _ = io.Copy(io.Discard, resp.Body)
	if resp.StatusCode != 200 {
		return fmt.Errorf("HTTP %d", resp.StatusCode)
	}
	return nil
}

func pathEscape(k string) string {
	return strings.ReplaceAll(strings.ReplaceAll(k, "%", "%25"), "/", "%2F")
}

// ---- health checks and discovery ----

// HealthLoop pings every known node. After 3 misses a node is marked down;
// with auto-evict on, it is also taken off the ring so its replicas take over
// and the data it held is copied again to keep `replicas` copies.
func (c *Cluster) HealthLoop(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		for _, n := range c.Snapshot() {
			err := c.ping(ctx, n.URL)
			c.mu.Lock()
			cur := c.nodes[n.Name]
			if cur == nil {
				c.mu.Unlock()
				continue
			}
			wasUp := cur.Up
			if err == nil {
				cur.Fails, cur.Up, cur.LastErr = 0, true, ""
			} else {
				cur.Fails++
				cur.LastErr = err.Error()
				if cur.Fails >= 3 {
					cur.Up = false
				}
			}
			nowUp, inRing := cur.Up, cur.InRing
			c.mu.Unlock()
			if wasUp && !nowUp {
				slog.Warn("node is down", "node", n.Name, "err", err)
				if c.evict && inRing {
					go func() {
						if _, err := c.Leave(context.Background(), n.Name, "auto-evict: "+n.Name+" missed 3 health checks"); err != nil {
							slog.Warn("auto-evict skipped", "node", n.Name, "err", err)
						}
					}()
				}
			}
			if !wasUp && nowUp {
				slog.Info("node is back", "node", n.Name)
			}
		}
	}
}

func (c *Cluster) ping(ctx context.Context, base string) error {
	ctx, cancel := context.WithTimeout(ctx, time.Second)
	defer cancel()
	req, _ := http.NewRequestWithContext(ctx, http.MethodGet, base+"/healthz", nil)
	return c.expectOK(req)
}

// DiscoverLoop keeps the ring equal to the set of pods behind a Kubernetes
// headless Service. The SRV record of a named port lists one target per ready pod,
// e.g. cache-0.cache.sd-ch05.svc.cluster.local:8081.
func (c *Cluster) DiscoverLoop(ctx context.Context, service string, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		_, srvs, err := net.DefaultResolver.LookupSRV(ctx, "http", "tcp", service)
		if err != nil {
			slog.Warn("discovery failed", "service", service, "err", err)
		} else {
			seen := map[string]bool{}
			for _, s := range srvs {
				host := strings.TrimSuffix(s.Target, ".")
				name, _, _ := strings.Cut(host, ".")
				seen[name] = true
				n, known := c.node(name)
				if !known || !n.InRing {
					url := fmt.Sprintf("http://%s:%d", host, s.Port)
					if _, err := c.Join(ctx, name, url, 1, "discovered "+name); err != nil {
						slog.Warn("join failed", "node", name, "err", err)
					}
				}
			}
			for _, n := range c.Snapshot() {
				if n.InRing && !seen[n.Name] {
					if _, err := c.Leave(ctx, n.Name, n.Name+" no longer behind "+service); err != nil {
						slog.Warn("leave failed", "node", n.Name, "err", err)
					}
				}
			}
		}
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
	}
}
