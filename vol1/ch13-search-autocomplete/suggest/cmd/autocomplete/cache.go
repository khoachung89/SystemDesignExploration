package main

import (
	"container/list"
	"sync"
	"time"
)

// lru is a small fixed-size cache with a time limit per entry.
type lru struct {
	mu    sync.Mutex
	max   int
	ttl   time.Duration
	order *list.List // front = most recently used
	items map[string]*list.Element
}

type lruItem struct {
	key     string
	value   []byte
	shard   int
	expires time.Time
}

func newLRU(max int, ttl time.Duration) *lru {
	return &lru{max: max, ttl: ttl, order: list.New(), items: map[string]*list.Element{}}
}

func (c *lru) get(key string) ([]byte, int, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	el, ok := c.items[key]
	if !ok {
		return nil, 0, false
	}
	it := el.Value.(*lruItem)
	if time.Now().After(it.expires) {
		c.order.Remove(el)
		delete(c.items, key)
		return nil, 0, false
	}
	c.order.MoveToFront(el)
	return it.value, it.shard, true
}

func (c *lru) put(key string, value []byte, shard int) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if el, ok := c.items[key]; ok {
		c.order.Remove(el)
	}
	c.items[key] = c.order.PushFront(&lruItem{key, value, shard, time.Now().Add(c.ttl)})
	for c.order.Len() > c.max {
		last := c.order.Back()
		c.order.Remove(last)
		delete(c.items, last.Value.(*lruItem).key)
	}
}

func (c *lru) len() int {
	c.mu.Lock()
	defer c.mu.Unlock()
	return c.order.Len()
}

func (c *lru) clear() {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.order.Init()
	c.items = map[string]*list.Element{}
}
