package node

import (
	"context"
	"encoding/json"
	"fmt"
	"log"
	"net/http"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch13/engine/internal/journal"
)

type journalPage struct {
	Epoch   int64           `json:"epoch"`
	Last    int64           `json:"last"`
	Entries []journal.Entry `json:"entries"`
}

// follow keeps pulling the leader's journal. Each poll says "I have up to
// seq N", which is also how the leader learns what the standby has stored.
func (n *Node) follow(ctx context.Context, leader string, gen int64) {
	client := &http.Client{Timeout: 5 * time.Second}
	for ctx.Err() == nil {
		n.mu.RLock()
		after, curGen := n.state.Seq, n.gen
		n.mu.RUnlock()
		if curGen != gen {
			gen = curGen
		}
		url := fmt.Sprintf("%s/journal?after=%d&limit=5000&wait=1000", leader, after)
		req, _ := http.NewRequestWithContext(ctx, "GET", url, nil)
		req.Header.Set("X-Standby", n.cfg.Name)
		resp, err := client.Do(req)
		if err != nil {
			n.setFollowErr(err.Error())
			sleep(ctx, 300*time.Millisecond)
			continue
		}
		if resp.StatusCode == http.StatusConflict {
			// the leader has fewer entries than we do: it was reset or replaced
			resp.Body.Close()
			n.mu.Lock()
			n.resetLocked()
			n.mu.Unlock()
			log.Printf("%s: leader is behind us, starting the copy again from 0", n.cfg.Name)
			continue
		}
		var page journalPage
		err = json.NewDecoder(resp.Body).Decode(&page)
		resp.Body.Close()
		if err != nil || resp.StatusCode != 200 {
			n.setFollowErr(fmt.Sprintf("leader answered %d", resp.StatusCode))
			sleep(ctx, 300*time.Millisecond)
			continue
		}
		if len(page.Entries) == 0 {
			n.setFollowErr("")
			continue
		}
		n.mu.Lock()
		if n.gen != gen || n.role != "standby" || ctx.Err() != nil {
			n.mu.Unlock()
			continue
		}
		ok := page.Entries[0].Seq == n.state.Seq+1
		for i, e := range page.Entries {
			if journal.Sum(e) != e.CRC || (i > 0 && e.Seq != page.Entries[i-1].Seq+1) {
				ok = false
			}
		}
		if ok {
			if err := n.jr.Append(page.Entries); err != nil {
				ok = false
			}
		}
		if ok {
			for _, e := range page.Entries {
				_ = n.applyEntry(e)
			}
			if page.Epoch > n.epoch {
				n.epoch = page.Epoch
				n.saveMeta()
			}
			n.followErr = ""
			n.broadcast()
		} else {
			n.followErr = "trang nhật ký không liền mạch, bỏ qua và hỏi lại"
		}
		n.mu.Unlock()
	}
}

func (n *Node) setFollowErr(s string) {
	n.mu.Lock()
	n.followErr = s
	n.mu.Unlock()
}

func sleep(ctx context.Context, d time.Duration) {
	select {
	case <-ctx.Done():
	case <-time.After(d):
	}
}
