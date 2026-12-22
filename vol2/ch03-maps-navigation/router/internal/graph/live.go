package graph

import (
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch03/router/internal/resp"
)

// Live reads the speeds the traffic worker writes to Redis, one hash per
// routing tile: field = segment id, value = "kmh,unix seconds". Each tile's
// hash is cached briefly so a route touching it a thousand times costs one
// Redis call.
type Live struct {
	rc     *resp.Client
	ttl    time.Duration
	maxAge time.Duration

	mu    sync.Mutex
	cache map[string]liveTile
}

type liveTile struct {
	at     time.Time
	speeds map[int64]float64
}

func NewLive(rc *resp.Client, cacheFor, maxAge time.Duration) *Live {
	return &Live{rc: rc, ttl: cacheFor, maxAge: maxAge, cache: map[string]liveTile{}}
}

func (l *Live) tile(id string) map[int64]float64 {
	l.mu.Lock()
	c, ok := l.cache[id]
	l.mu.Unlock()
	if ok && time.Since(c.at) < l.ttl {
		return c.speeds
	}
	h, err := l.rc.HGetAll("traffic:" + id)
	speeds := map[int64]float64{}
	if err == nil {
		cutoff := time.Now().Add(-l.maxAge).Unix()
		for k, v := range h {
			parts := strings.SplitN(v, ",", 2)
			if len(parts) != 2 {
				continue
			}
			kmh, e1 := strconv.ParseFloat(parts[0], 64)
			ts, e2 := strconv.ParseInt(parts[1], 10, 64)
			id, e3 := strconv.ParseInt(k, 10, 64)
			if e1 == nil && e2 == nil && e3 == nil && ts >= cutoff {
				speeds[id] = kmh
			}
		}
	} // Redis down: plan on speed limits rather than fail the request.
	l.mu.Lock()
	l.cache[id] = liveTile{time.Now(), speeds}
	l.mu.Unlock()
	return speeds
}

func (l *Live) Speed(tile string, edge int64) (float64, bool) {
	v, ok := l.tile(tile)[edge]
	return v, ok
}

// Tile returns every fresh speed in one routing tile (used to draw traffic).
func (l *Live) Tile(tile string) map[int64]float64 { return l.tile(tile) }
