package main

import (
	"context"
	"log/slog"
	"slices"
	"sync"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol1/ch05-consistent-hashing/server/internal/ring"
	"github.com/khoachung89/systemdesignexploration/vol1/ch05-consistent-hashing/server/internal/store"
)

// RebalanceReport says what one rebalance did. The UI shows it after every
// add/remove so you can compare "keys moved" with the 1/N rule of thumb.
type RebalanceReport struct {
	Reason      string    `json:"reason"`
	At          time.Time `json:"at"`
	RingNodes   []string  `json:"ring_nodes"`
	ScannedKeys int       `json:"scanned_keys"`
	KeysMoved   int       `json:"keys_moved"` // keys whose primary owner differs between the old and new ring
	Copies      int       `json:"copies"`     // values copied to a node that should hold them
	Deletes     int       `json:"deletes"`    // copies removed from nodes that no longer own the key
	Failures    int       `json:"failures"`
	DurationMs  int64     `json:"duration_ms"`
}

// rebalanceLocked makes every live node hold exactly the keys the current ring
// gives it. It works from what the nodes actually hold, not from a diff of the
// old and new ring, so it also repairs copies lost when a node crashed.
//
//  1. List the keys (and versions) on every live node, on the ring or not.
//  2. For each key, find its owners on the current ring and the newest version anywhere.
//  3. Copy the newest version to owners that lack it.
//  4. Only once an owner holds it, delete it from nodes that are no longer owners.
//
// Caller must hold changeMu.
func (c *Cluster) rebalanceLocked(ctx context.Context, prev *ring.Ring, reason string) *RebalanceReport {
	start := time.Now()
	r := c.Ring()
	rep := &RebalanceReport{Reason: reason, At: start.UTC(), RingNodes: r.Nodes()}

	type holding struct {
		node    string
		version int64
	}
	holdings := map[string][]holding{}
	var mu sync.Mutex
	var wg sync.WaitGroup
	for _, n := range c.Snapshot() {
		if !n.Up {
			continue
		}
		wg.Go(func() {
			kvs, err := c.listKeys(ctx, n.Name)
			mu.Lock()
			defer mu.Unlock()
			if err != nil {
				rep.Failures++
				slog.Warn("rebalance: cannot list keys", "node", n.Name, "err", err)
				return
			}
			for _, kv := range kvs {
				holdings[kv.Key] = append(holdings[kv.Key], holding{n.Name, kv.Version})
			}
		})
	}
	wg.Wait()
	rep.ScannedKeys = len(holdings)

	// Work through keys with a small pool of goroutines.
	type job struct {
		key string
		hs  []holding
	}
	jobs := make(chan job)
	var res sync.Mutex
	for range 16 {
		wg.Go(func() {
			for j := range jobs {
				owners := r.Owners(j.key, c.replicas)
				newest := slices.MaxFunc(j.hs, func(a, b holding) int { return cmpInt(a.version, b.version) })
				has := map[string]int64{}
				for _, h := range j.hs {
					has[h.node] = h.version
				}
				var item store.Item
				loaded := false
				copies, fails, ownersOK := 0, 0, 0
				for _, o := range owners {
					if n, ok := c.node(o); !ok || !n.Up {
						continue // a down owner gets its copy on a later rebalance
					}
					if has[o] >= newest.version {
						ownersOK++
						continue
					}
					if !loaded {
						it, code, err := c.getItem(ctx, newest.node, j.key)
						if err != nil || code != 200 {
							fails++
							break
						}
						item, loaded = it, true
					}
					if err := c.putItem(ctx, o, j.key, item); err != nil {
						fails++
						continue
					}
					copies++
					ownersOK++
				}
				deletes := 0
				if ownersOK > 0 { // never delete the last copy
					for _, h := range j.hs {
						if !slices.Contains(owners, h.node) {
							if err := c.deleteItem(ctx, h.node, j.key, h.version); err != nil {
								fails++
							} else {
								deletes++
							}
						}
					}
				}
				moved := false
				if prev != nil && len(owners) > 0 {
					if old := prev.Owners(j.key, 1); len(old) > 0 && old[0] != owners[0] {
						moved = true
					}
				}
				res.Lock()
				rep.Copies += copies
				rep.Deletes += deletes
				rep.Failures += fails
				if moved {
					rep.KeysMoved++
				}
				res.Unlock()
			}
		})
	}
	for k, hs := range holdings {
		jobs <- job{k, hs}
	}
	close(jobs)
	wg.Wait()

	rep.DurationMs = time.Since(start).Milliseconds()
	c.mu.Lock()
	c.last = rep
	c.mu.Unlock()
	slog.Info("rebalance done", "reason", reason, "keys", rep.ScannedKeys, "moved", rep.KeysMoved,
		"copies", rep.Copies, "deletes", rep.Deletes, "failures", rep.Failures, "ms", rep.DurationMs)
	return rep
}

func cmpInt(a, b int64) int {
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}
	return 0
}
