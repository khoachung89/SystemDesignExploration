// Package node runs one engine process: the sequencer and matching engine
// when it is the primary, or a hot standby that copies the primary's journal
// and replays it. Only the primary accepts orders.
package node

import (
	"context"
	"encoding/json"
	"errors"
	"log"
	"os"
	"path/filepath"
	"strconv"
	"sync"
	"sync/atomic"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch13/engine/internal/journal"
	"github.com/khoachung89/systemdesignexploration/vol2/ch13/engine/internal/market"
)

type Config struct {
	DataDir   string
	Role      string // primary or standby (only used the very first start)
	Leader    string // the primary's URL, for a standby
	Name      string
	Fsync     bool
	ReplWait  time.Duration // how long the primary waits for the standby (semi-sync)
	MaxBatch  int
	EventKeep int
}

type persisted struct {
	Role   string `json:"role"`
	Epoch  int64  `json:"epoch"`
	Leader string `json:"leader"`
}

type pending struct {
	cmd  market.Cmd
	raw  json.RawMessage
	done chan result
}

type result struct {
	Seq    int64          `json:"seq"`
	Events []market.Event `json:"events"`
	err    error
}

type Node struct {
	cfg Config

	mu        sync.RWMutex // guards everything below
	role      string
	epoch     int64
	leader    string
	state     *market.State
	entries   []journal.Entry
	events    []market.Event
	evBase    int64 // eseq of events[0] - 1 (older events are dropped from memory)
	jr        *journal.Journal
	notify    chan struct{}
	stop      context.CancelFunc
	followErr string
	gen       int64 // bumps on reset so waiters and loops notice

	in chan *pending

	// replication progress reported by the standby's own polls
	replSeq      atomic.Int64
	replLastPoll atomic.Int64 // unix nanos
	replWaits    atomic.Int64
	replTimeouts atomic.Int64

	startedAt time.Time
	replayMS  float64
	replayed  int
}

var ErrNotPrimary = errors.New("not the primary")

// HoldIfDown waits out a lab "crash for N ms" before the engine starts.
func HoldIfDown(dataDir string) {
	p := filepath.Join(dataDir, "down_until")
	b, err := os.ReadFile(p)
	if err != nil {
		return
	}
	_ = os.Remove(p)
	if until, err := strconv.ParseInt(string(b), 10, 64); err == nil {
		if d := time.Until(time.Unix(0, until)); d > 0 {
			log.Printf("lab crash: staying down for %v", d.Round(time.Millisecond))
			time.Sleep(d)
		}
	}
}

func New(cfg Config) (*Node, error) {
	if err := os.MkdirAll(cfg.DataDir, 0o755); err != nil {
		return nil, err
	}
	n := &Node{cfg: cfg, in: make(chan *pending, 4096), notify: make(chan struct{}), startedAt: time.Now()}
	p := persisted{Role: cfg.Role, Epoch: 1, Leader: cfg.Leader}
	if b, err := os.ReadFile(n.metaPath()); err == nil {
		_ = json.Unmarshal(b, &p) // a node that was promoted or demoted keeps that role across restarts
	}
	n.role, n.epoch, n.leader = p.Role, p.Epoch, p.Leader
	if err := n.load(); err != nil {
		return nil, err
	}
	n.saveMeta()
	n.startRole()
	return n, nil
}

func (n *Node) metaPath() string    { return filepath.Join(n.cfg.DataDir, "node.json") }
func (n *Node) journalPath() string { return filepath.Join(n.cfg.DataDir, "journal.log") }

func (n *Node) saveMeta() {
	b, _ := json.Marshal(persisted{n.role, n.epoch, n.leader})
	tmp := n.metaPath() + ".tmp"
	if os.WriteFile(tmp, b, 0o644) == nil {
		_ = os.Rename(tmp, n.metaPath())
	}
}

// load opens the journal and replays it into a fresh state.
func (n *Node) load() error {
	t := time.Now()
	jr, entries, err := journal.Open(n.journalPath(), n.cfg.Fsync)
	if err != nil {
		return err
	}
	n.jr, n.state, n.entries, n.events, n.evBase = jr, market.NewState(), nil, nil, 0
	for _, e := range entries {
		if err := n.applyEntry(e); err != nil {
			return err
		}
	}
	n.replayMS = float64(time.Since(t).Microseconds()) / 1000
	n.replayed = len(entries)
	if st := jr.Stats(); st.Truncated > 0 {
		log.Printf("journal: cut %d bytes of a torn write", st.Truncated)
	}
	log.Printf("%s: replayed %d commands in %.1f ms as %s (epoch %d)", n.cfg.Name, len(entries), n.replayMS, n.role, n.epoch)
	return nil
}

// applyEntry must be called with mu held (or before the node is shared).
func (n *Node) applyEntry(e journal.Entry) error {
	var c market.Cmd
	if err := json.Unmarshal(e.Cmd, &c); err != nil {
		return err
	}
	n.entries = append(n.entries, e)
	evs := n.state.Apply(c, e.Seq, e.TS)
	n.events = append(n.events, evs...)
	if keep := n.cfg.EventKeep; keep > 0 && len(n.events) > keep*2 {
		drop := len(n.events) - keep
		n.evBase += int64(drop)
		n.events = append([]market.Event(nil), n.events[drop:]...)
	}
	return nil
}

func (n *Node) broadcast() {
	close(n.notify)
	n.notify = make(chan struct{})
}

func (n *Node) startRole() {
	ctx, cancel := context.WithCancel(context.Background())
	n.stop = cancel
	if n.role == "primary" {
		go n.sequencer(ctx)
	} else {
		go n.follow(ctx, n.leader, n.gen)
	}
}

// Submit hands a command to the sequencer and waits for its events.
func (n *Node) Submit(ctx context.Context, c market.Cmd) (result, error) {
	n.mu.RLock()
	primary := n.role == "primary"
	n.mu.RUnlock()
	if !primary {
		return result{}, ErrNotPrimary
	}
	raw, _ := json.Marshal(c)
	p := &pending{cmd: c, raw: raw, done: make(chan result, 1)}
	select {
	case n.in <- p:
	case <-ctx.Done():
		return result{}, ctx.Err()
	}
	select {
	case r := <-p.done:
		return r, r.err
	case <-ctx.Done():
		return result{}, ctx.Err()
	}
}

// sequencer is the single writer. It drains whatever orders are waiting,
// stamps them with consecutive numbers, writes them with one fsync, waits
// briefly for the standby, then matches them in order.
func (n *Node) sequencer(ctx context.Context) {
	for {
		var batch []*pending
		select {
		case <-ctx.Done():
			return
		case p := <-n.in:
			batch = append(batch, p)
		}
	drain:
		for len(batch) < n.cfg.MaxBatch {
			select {
			case p := <-n.in:
				batch = append(batch, p)
			default:
				break drain
			}
		}
		n.mu.Lock()
		if n.role != "primary" {
			n.mu.Unlock()
			for _, p := range batch {
				p.done <- result{err: ErrNotPrimary}
			}
			continue
		}
		seq := n.state.Seq
		now := time.Now().UnixNano()
		entries := make([]journal.Entry, len(batch))
		for i, p := range batch {
			seq++
			e := journal.Entry{Seq: seq, TS: now, Cmd: p.raw}
			e.CRC = journal.Sum(e)
			entries[i] = e
		}
		if err := n.jr.Append(entries); err != nil {
			n.mu.Unlock()
			for _, p := range batch {
				p.done <- result{err: err}
			}
			continue
		}
		results := make([]result, len(batch))
		for i, e := range entries {
			before := len(n.events)
			_ = n.applyEntry(e)
			evs := n.events
			if before > len(evs) { // events were trimmed during this apply
				before = 0
			}
			results[i] = result{Seq: e.Seq, Events: append([]market.Event(nil), evs[before:]...)}
		}
		n.broadcast()
		n.mu.Unlock()
		n.waitReplica(ctx, seq)
		for i, p := range batch {
			p.done <- results[i]
		}
	}
}

// waitReplica is semi-synchronous replication: if a standby has polled
// recently, hold the reply until the standby has asked for entries past seq
// (meaning it has them on disk) or until ReplWait runs out.
func (n *Node) waitReplica(ctx context.Context, seq int64) {
	if n.cfg.ReplWait <= 0 || time.Since(time.Unix(0, n.replLastPoll.Load())) > 2*time.Second {
		return
	}
	n.replWaits.Add(1)
	deadline := time.Now().Add(n.cfg.ReplWait)
	for n.replSeq.Load() < seq {
		if time.Now().After(deadline) || ctx.Err() != nil {
			n.replTimeouts.Add(1)
			return
		}
		time.Sleep(200 * time.Microsecond)
	}
}

// Promote turns a standby into the primary with a higher epoch.
func (n *Node) Promote(minEpoch int64) (int64, error) {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.role == "primary" {
		return n.epoch, nil
	}
	n.stop()
	n.role = "primary"
	n.epoch = max(n.epoch, minEpoch) + 1
	n.leader = ""
	n.followErr = ""
	n.saveMeta()
	n.startRole()
	log.Printf("%s: promoted to primary at seq %d, epoch %d", n.cfg.Name, n.state.Seq, n.epoch)
	return n.epoch, nil
}

var ErrStaleLeader = errors.New("leader epoch is not newer than ours")

// Follow demotes this node behind a newer leader. Whatever it holds is thrown
// away and copied again from the leader, because entries it wrote alone
// after losing the lead were never confirmed to anyone.
func (n *Node) Follow(leader string, leaderEpoch int64) error {
	n.mu.Lock()
	defer n.mu.Unlock()
	if n.role == "primary" && leaderEpoch <= n.epoch {
		return ErrStaleLeader
	}
	if n.role == "standby" && n.leader == leader && n.epoch == leaderEpoch {
		return nil
	}
	n.stop()
	n.role, n.leader, n.epoch = "standby", leader, leaderEpoch
	n.resetLocked()
	n.saveMeta()
	n.startRole()
	log.Printf("%s: now following %s (epoch %d)", n.cfg.Name, leader, leaderEpoch)
	return nil
}

func (n *Node) resetLocked() {
	_ = n.jr.Reset()
	n.state, n.entries, n.events, n.evBase = market.NewState(), nil, nil, 0
	n.gen++
	n.replSeq.Store(0)
	n.broadcast()
}

// Reset wipes the node (lab only).
func (n *Node) Reset() {
	n.mu.Lock()
	defer n.mu.Unlock()
	n.resetLocked()
}
