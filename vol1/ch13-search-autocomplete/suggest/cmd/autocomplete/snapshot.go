package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"sort"
	"time"

	"sd/ch13/suggest/internal/fold"
	"sd/ch13/suggest/internal/trie"
)

// Meta describes the current snapshot: its version and how the key space is
// split between shards. Shard i holds the queries whose first character
// (after folding) is >= Starts[i] and < Starts[i+1].
type Meta struct {
	Version int64    `json:"version"`
	Starts  []string `json:"starts"`
	BuiltAt int64    `json:"built_at"`
	Total   int      `json:"total"`
}

// ShardFor picks the shard for a folded key using the split points.
func (m *Meta) ShardFor(key string) int {
	if len(m.Starts) == 0 {
		return 0
	}
	first := ""
	for _, r := range key {
		first = string(r)
		break
	}
	// last start <= first
	i := sort.Search(len(m.Starts), func(i int) bool { return m.Starts[i] > first }) - 1
	if i < 0 {
		i = 0
	}
	return i
}

var client = &http.Client{Timeout: 10 * time.Second}

func getJSON(url string, out any) error {
	resp, err := client.Get(url)
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != 200 {
		return fmt.Errorf("%s: %s", url, resp.Status)
	}
	return json.NewDecoder(resp.Body).Decode(out)
}

func fetchMeta(base string) (*Meta, error) {
	var m Meta
	if err := getJSON(base+"/internal/snapshot/meta", &m); err != nil {
		return nil, err
	}
	return &m, nil
}

type shardSnapshot struct {
	Version int64        `json:"version"`
	Shard   int          `json:"shard"`
	Entries []trie.Entry `json:"entries"`
}

func fetchShard(base string, version int64, shard int) (*shardSnapshot, error) {
	var s shardSnapshot
	url := fmt.Sprintf("%s/internal/snapshot?version=%d&shard=%d", base, version, shard)
	if err := getJSON(url, &s); err != nil {
		return nil, err
	}
	return &s, nil
}

// keyOf is used by tests and the gateway: the folded form of what the user typed.
func keyOf(q string) string { return fold.Prefix(q) }
