// Package replica keeps one partition's role on this broker (leader or follower),
// the in-sync replica set (ISR) and the high watermark (HW).
//
// Terms used throughout:
//
//	LEO  log end offset: the next offset this copy will write.
//	HW   high watermark: every replica in the ISR has everything below it.
//	     Consumers only see records below HW, so they never read something
//	     that a leader change could take away.
//	ISR  replicas that are caught up with the leader (the leader included).
package replica

import (
	"sort"
	"sync"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch04/broker/internal/storage"
)

type Role string

const (
	Leader   Role = "leader"
	Follower Role = "follower"
)

type follower struct {
	leo      uint64
	caughtUp time.Time // last time this follower had everything the leader had
}

type Partition struct {
	Topic string
	ID    int
	Log   *storage.Log

	mu        sync.Mutex
	changed   *sync.Cond // broadcast when HW or LEO moves
	role      Role
	epoch     int
	leader    int
	replicas  []int
	isr       []int
	hw        uint64
	followers map[int]*follower
}

func New(topic string, id int, log *storage.Log) *Partition {
	p := &Partition{Topic: topic, ID: id, Log: log, followers: map[int]*follower{}}
	p.changed = sync.NewCond(&p.mu)
	// After a restart we do not know the HW yet; the leader will tell us.
	p.hw = 0
	return p
}

type View struct {
	Role     Role   `json:"role"`
	Epoch    int    `json:"epoch"`
	Leader   int    `json:"leader"`
	ISR      []int  `json:"isr"`
	HW       uint64 `json:"hw"`
	LEO      uint64 `json:"leo"`
	Start    uint64 `json:"start"`
	Bytes    int64  `json:"bytes"`
	Segments int    `json:"segments"`
}

func (p *Partition) View() View {
	p.mu.Lock()
	defer p.mu.Unlock()
	return View{p.role, p.epoch, p.leader, append([]int(nil), p.isr...), p.hw, p.Log.End(), p.Log.Start(), p.Log.Bytes(), p.Log.Segments()}
}

// BecomeLeader is called when the controller names this broker leader for a new epoch.
func (p *Partition) BecomeLeader(epoch int, replicas, isr []int, me int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.role == Leader && p.epoch == epoch {
		return
	}
	p.role, p.epoch, p.leader, p.replicas = Leader, epoch, me, replicas
	p.isr = append([]int(nil), isr...)
	p.followers = map[int]*follower{}
	now := time.Now()
	for _, r := range replicas {
		if r != me {
			// Give every follower a fresh grace period instead of dropping it at once.
			p.followers[r] = &follower{caughtUp: now}
		}
	}
	if p.hw > p.Log.End() {
		p.hw = p.Log.End()
	}
	p.changed.Broadcast()
}

// BecomeFollower cuts the local log back to the HW: anything above it may not
// exist on the new leader, and keeping it would make the copies differ.
func (p *Partition) BecomeFollower(epoch, leader int, replicas []int) (truncatedFrom uint64, cut uint64, err error) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.role == Follower && p.epoch == epoch && p.leader == leader {
		return 0, 0, nil
	}
	p.role, p.epoch, p.leader, p.replicas, p.isr = Follower, epoch, leader, replicas, nil
	end := p.Log.End()
	if end > p.hw {
		if err := p.Log.Truncate(p.hw); err != nil {
			return end, 0, err
		}
		cut = end - p.hw
	}
	p.changed.Broadcast()
	return end, cut, nil
}

func (p *Partition) Role() (Role, int, int) {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.role, p.epoch, p.leader
}

func (p *Partition) ISRSize() int {
	p.mu.Lock()
	defer p.mu.Unlock()
	return len(p.isr)
}

// FollowerFetched records that follower `id` asked for records from `leo`,
// which means it already has everything below `leo`. It returns the new HW.
func (p *Partition) FollowerFetched(id int, leo uint64) uint64 {
	p.mu.Lock()
	defer p.mu.Unlock()
	f, ok := p.followers[id]
	if !ok {
		return p.hw
	}
	f.leo = leo
	if leo >= p.Log.End() {
		f.caughtUp = time.Now()
	}
	p.advanceHW()
	return p.hw
}

// Appended is called by the leader after writing, so a single-replica ISR moves HW too.
func (p *Partition) Appended() {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.advanceHW()
	p.changed.Broadcast()
}

func (p *Partition) advanceHW() {
	if p.role != Leader {
		return
	}
	hw := p.Log.End()
	for _, r := range p.isr {
		if f, ok := p.followers[r]; ok && f.leo < hw {
			hw = f.leo
		}
	}
	if hw > p.hw {
		p.hw = hw
		p.changed.Broadcast()
	}
}

// CheckISR drops followers that have not caught up for `lag` and adds back those
// that have. It returns the new ISR and whether it changed.
func (p *Partition) CheckISR(me int, lag time.Duration) ([]int, bool) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if p.role != Leader {
		return nil, false
	}
	isr := []int{me}
	for id, f := range p.followers {
		if time.Since(f.caughtUp) < lag && f.leo >= p.hw {
			isr = append(isr, id)
		}
	}
	sort.Ints(isr)
	old := append([]int(nil), p.isr...)
	sort.Ints(old)
	if equal(isr, old) {
		return isr, false
	}
	p.isr = isr
	p.advanceHW()
	p.changed.Broadcast()
	return isr, true
}

// SetHWFromLeader: a follower may only expose what it has itself.
func (p *Partition) SetHWFromLeader(hw uint64) {
	p.mu.Lock()
	defer p.mu.Unlock()
	if e := p.Log.End(); hw > e {
		hw = e
	}
	if hw > p.hw {
		p.hw = hw
		p.changed.Broadcast()
	}
}

func (p *Partition) HW() uint64 {
	p.mu.Lock()
	defer p.mu.Unlock()
	return p.hw
}

// WaitHW blocks until HW >= target, the role changes, or the timeout passes.
func (p *Partition) WaitHW(target uint64, epoch int, timeout time.Duration) bool {
	deadline := time.Now().Add(timeout)
	t := time.AfterFunc(timeout, func() { p.mu.Lock(); p.changed.Broadcast(); p.mu.Unlock() })
	defer t.Stop()
	p.mu.Lock()
	defer p.mu.Unlock()
	for p.hw < target && p.role == Leader && p.epoch == epoch && time.Now().Before(deadline) {
		p.changed.Wait()
	}
	return p.hw >= target
}

// WaitData blocks until there is something past `from` below `limit`, or the timeout.
func (p *Partition) WaitData(from uint64, replica bool, timeout time.Duration) {
	deadline := time.Now().Add(timeout)
	t := time.AfterFunc(timeout, func() { p.mu.Lock(); p.changed.Broadcast(); p.mu.Unlock() })
	defer t.Stop()
	p.mu.Lock()
	defer p.mu.Unlock()
	for time.Now().Before(deadline) {
		limit := p.hw
		if replica {
			limit = p.Log.End()
		}
		if limit > from {
			return
		}
		p.changed.Wait()
	}
}

func equal(a, b []int) bool {
	if len(a) != len(b) {
		return false
	}
	for i := range a {
		if a[i] != b[i] {
			return false
		}
	}
	return true
}
