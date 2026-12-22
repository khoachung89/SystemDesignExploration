package main

import (
	"context"
	"math/rand/v2"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/merkle"
	"github.com/khoachung89/systemdesignexploration/vol1/ch06-key-value-store/server/internal/storage"
)

// sharedDigests lists keys this node holds that peer should also hold
// (both are among the key's N owners), with a digest of their versions.
func (s *Store) sharedDigests(peer string) (map[string]string, map[string][]storage.Version) {
	digests := map[string]string{}
	data := map[string][]storage.Version{}
	for _, k := range s.engine.Keys() {
		owners := s.ring.Owners(k, s.n)
		if !slices.Contains(owners, peer) || !slices.Contains(owners, s.name) {
			continue
		}
		vs, err := s.engine.Get(k)
		if err != nil {
			continue
		}
		digests[k] = digest(storage.Reconcile(vs))
		data[k] = vs
	}
	return digests, data
}

type AEReport struct {
	Peer     string `json:"peer"`
	SameRoot bool   `json:"same_root"`
	Compared int    `json:"hashes_compared"`
	Buckets  []int  `json:"buckets"`
	Pulled   int    `json:"pulled"`
	Pushed   int    `json:"pushed"`
	Error    string `json:"error,omitempty"`
}

// SyncWith compares Merkle trees with one peer and exchanges only the buckets that differ.
func (s *Store) SyncWith(ctx context.Context, peer string) AEReport {
	rep := AEReport{Peer: peer}
	mine, myData := s.sharedDigests(peer)
	var theirs merkle.Tree
	if err := s.call(ctx, peer, "GET", "/internal/merkle?peer="+s.name, nil, &theirs); err != nil {
		rep.Error = err.Error()
		return rep
	}
	tree := merkle.Build(mine)
	rep.Buckets, rep.Compared = merkle.Diff(tree, theirs)
	if rep.Buckets == nil {
		rep.Buckets = []int{}
	}
	rep.SameRoot = len(rep.Buckets) == 0
	if rep.SameRoot {
		return rep
	}
	parts := make([]string, len(rep.Buckets))
	for i, b := range rep.Buckets {
		parts[i] = strconv.Itoa(b)
	}
	// pull: their keys in those buckets
	var theirData map[string][]storage.Version
	if err := s.call(ctx, peer, "GET", "/internal/buckets?peer="+s.name+"&b="+strings.Join(parts, ","), nil, &theirData); err != nil {
		rep.Error = err.Error()
		return rep
	}
	for k, vs := range theirData {
		if digest(storage.Reconcile(vs)) != mine[k] {
			if _, err := s.engine.Merge(k, vs); err == nil {
				rep.Pulled++
			}
		}
	}
	// push: our keys in those buckets that they lack or have differently
	var push []putReq
	for k, vs := range myData {
		if !slices.Contains(rep.Buckets, merkle.Bucket(k)) {
			continue
		}
		if tv, ok := theirData[k]; ok && digest(storage.Reconcile(tv)) == mine[k] {
			continue
		}
		push = append(push, putReq{Key: k, Versions: vs})
	}
	if len(push) > 0 {
		if err := s.call(ctx, peer, "POST", "/internal/putmany", push, nil); err == nil {
			rep.Pushed = len(push)
		}
	}
	s.events.Add("anti-entropy", "anti-entropy with %s: %d of 64 buckets differed (%d hashes compared), pulled %d, pushed %d",
		peer, len(rep.Buckets), rep.Compared, rep.Pulled, rep.Pushed)
	return rep
}

func (s *Store) AntiEntropyLoop(ctx context.Context, every time.Duration) {
	t := time.NewTicker(every)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
		}
		if s.isDown() {
			continue
		}
		var peers []string
		for _, m := range s.View() {
			if m.Name != s.name && m.Alive {
				peers = append(peers, m.Name)
			}
		}
		if len(peers) == 0 {
			continue
		}
		c, cancel := context.WithTimeout(ctx, 10*time.Second)
		s.SyncWith(c, peers[rand.IntN(len(peers))])
		cancel()
	}
}
