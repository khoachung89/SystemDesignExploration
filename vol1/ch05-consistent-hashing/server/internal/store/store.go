// Package store is the in-memory key-value map inside one cache node.
// Every value carries a version; a write with an older version is ignored
// (last write wins), so copying keys around during a rebalance can never
// overwrite fresher data with stale data.
package store

import (
	"sort"
	"sync"
)

type Item struct {
	Value   []byte `json:"value"`
	Version int64  `json:"version"`
}

type KeyVersion struct {
	Key     string `json:"key"`
	Version int64  `json:"version"`
}

type Store struct {
	mu    sync.RWMutex
	items map[string]Item
}

func New() *Store { return &Store{items: map[string]Item{}} }

func (s *Store) Get(k string) (Item, bool) {
	s.mu.RLock()
	defer s.mu.RUnlock()
	it, ok := s.items[k]
	return it, ok
}

// Put stores the item unless the node already has a newer version.
// It reports whether the write was applied.
func (s *Store) Put(k string, it Item) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	if cur, ok := s.items[k]; ok && cur.Version > it.Version {
		return false
	}
	s.items[k] = it
	return true
}

// Delete removes the key if its version is not newer than the given one.
// version 0 means "delete whatever is there".
func (s *Store) Delete(k string, version int64) bool {
	s.mu.Lock()
	defer s.mu.Unlock()
	cur, ok := s.items[k]
	if !ok || (version > 0 && cur.Version > version) {
		return false
	}
	delete(s.items, k)
	return true
}

func (s *Store) Len() int {
	s.mu.RLock()
	defer s.mu.RUnlock()
	return len(s.items)
}

func (s *Store) Keys() []KeyVersion {
	s.mu.RLock()
	out := make([]KeyVersion, 0, len(s.items))
	for k, it := range s.items {
		out = append(out, KeyVersion{k, it.Version})
	}
	s.mu.RUnlock()
	sort.Slice(out, func(i, j int) bool { return out[i].Key < out[j].Key })
	return out
}

func (s *Store) Clear() {
	s.mu.Lock()
	s.items = map[string]Item{}
	s.mu.Unlock()
}
