package main

import (
	"testing"
	"time"
)

func TestShardFor(t *testing.T) {
	m := &Meta{Starts: []string{"", "h", "q"}}
	cases := map[string]int{"apple": 0, "9gag": 0, "ha noi": 1, "pho": 1, "q": 2, "zalo": 2, "": 0}
	for k, want := range cases {
		if got := m.ShardFor(k); got != want {
			t.Errorf("ShardFor(%q) = %d, want %d", k, got, want)
		}
	}
}

func TestLRU(t *testing.T) {
	c := newLRU(2, 50*time.Millisecond)
	c.put("a", []byte("1"), 0)
	c.put("b", []byte("2"), 0)
	c.get("a") // a becomes most recent
	c.put("c", []byte("3"), 1)
	if _, _, ok := c.get("b"); ok {
		t.Fatal("b should have been evicted")
	}
	if v, s, ok := c.get("c"); !ok || string(v) != "3" || s != 1 {
		t.Fatal("c missing")
	}
	time.Sleep(60 * time.Millisecond)
	if _, _, ok := c.get("a"); ok {
		t.Fatal("a should have expired")
	}
}
