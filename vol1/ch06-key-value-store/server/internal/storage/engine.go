// Package storage is a small LSM-style engine, the shape used by Cassandra,
// RocksDB and LevelDB:
//
//	write -> append to the write-ahead log (WAL) and fsync -> update the memtable (RAM)
//	memtable full -> write it out as a sorted, immutable SSTable file, empty the WAL
//	read -> memtable, then SSTables newest first (skipping files whose bloom filter says no)
//	too many SSTables -> compaction merges them into one
//
// Files are JSON lines so you can open them and look.
package storage

import (
	"bufio"
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"runtime"
	"slices"
	"sort"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

type record struct {
	Key      string    `json:"key"`
	Versions []Version `json:"versions"`
}

type sstable struct {
	path  string
	seq   int
	index map[string]int64 // key -> byte offset of its line
	keys  []string         // sorted
	bloom *Bloom
}

type Stats struct {
	MemtableKeys  int   `json:"memtable_keys"`
	SSTables      int   `json:"sstables"`
	SSTableKeys   []int `json:"sstable_keys"`
	WALBytes      int64 `json:"wal_bytes"`
	BloomSkips    int64 `json:"bloom_skips"`     // SSTable reads avoided by a bloom filter
	BloomFalsePos int64 `json:"bloom_false_pos"` // bloom said maybe, file did not have it
	Flushes       int64 `json:"flushes"`
	Compactions   int64 `json:"compactions"`
}

type Engine struct {
	mu           sync.RWMutex
	dir          string
	mem          map[string][]Version
	wal          *os.File
	tables       []*sstable // oldest first
	nextSeq      int
	flushAt      int
	compactAt    int
	tombstoneTTL time.Duration

	bloomSkips, bloomFP, flushes, compactions atomic.Int64
}

func Open(dir string, flushAt, compactAt int) (*Engine, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	e := &Engine{dir: dir, mem: map[string][]Version{}, flushAt: max(flushAt, 1), compactAt: max(compactAt, 2),
		tombstoneTTL: 5 * time.Minute}
	paths, _ := filepath.Glob(filepath.Join(dir, "sstable-*.jsonl"))
	sort.Strings(paths)
	for _, p := range paths {
		t, err := loadTable(p)
		if err != nil {
			return nil, fmt.Errorf("load %s: %w", p, err)
		}
		e.tables = append(e.tables, t)
		e.nextSeq = max(e.nextSeq, t.seq+1)
	}
	// Replay the WAL: these writes were acknowledged but not yet in an SSTable.
	walPath := filepath.Join(dir, "wal.jsonl")
	if err := trimTornLine(walPath); err != nil {
		return nil, err
	}
	if f, err := os.Open(walPath); err == nil {
		sc := bufio.NewScanner(f)
		sc.Buffer(make([]byte, 1<<20), 1<<24)
		for sc.Scan() {
			var r record
			if json.Unmarshal(sc.Bytes(), &r) == nil {
				e.mem[r.Key] = Reconcile(e.mem[r.Key], r.Versions)
			}
		}
		f.Close()
	}
	w, err := os.OpenFile(walPath, os.O_CREATE|os.O_APPEND|os.O_WRONLY, 0o644)
	if err != nil {
		return nil, err
	}
	e.wal = w
	return e, syncDir(dir)
}

// trimTornLine cuts a half-written last line. That write was never acknowledged,
// and the next append would be glued onto it and lost with it on replay.
func trimTornLine(path string) error {
	b, err := os.ReadFile(path)
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	if end := bytes.LastIndexByte(b, '\n') + 1; end < len(b) {
		return os.Truncate(path, int64(end))
	}
	return nil
}

// syncDir makes a new or renamed file name survive a power cut; fsync on the
// file itself only covers its contents. Windows cannot fsync a directory.
func syncDir(dir string) error {
	if runtime.GOOS == "windows" {
		return nil
	}
	d, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer d.Close()
	return d.Sync()
}

// appendWAL returns only once the line is on disk, not just in the OS page
// cache, so an acknowledged write survives a power cut.
func (e *Engine) appendWAL(line []byte) error {
	_, err := e.wal.Write(append(line, '\n'))
	if err == nil {
		err = e.wal.Sync()
	}
	if err != nil {
		trimTornLine(e.wal.Name()) // best effort; the caller reports err
	}
	return err
}

func tableName(seq int) string { return fmt.Sprintf("sstable-%06d.jsonl", seq) }

func loadTable(path string) (*sstable, error) {
	var seq int
	fmt.Sscanf(filepath.Base(path), "sstable-%06d.jsonl", &seq)
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	t := &sstable{path: path, seq: seq, index: map[string]int64{}}
	rd := bufio.NewReader(f)
	var off int64
	for {
		line, err := rd.ReadBytes('\n')
		if len(line) > 0 {
			var r struct {
				Key string `json:"key"`
			}
			if json.Unmarshal(line, &r) == nil {
				t.index[r.Key] = off
				t.keys = append(t.keys, r.Key)
			}
			off += int64(len(line))
		}
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
	}
	t.bloom = NewBloom(len(t.keys))
	for _, k := range t.keys {
		t.bloom.Add(k)
	}
	return t, nil
}

func (t *sstable) get(key string) ([]Version, error) {
	off, ok := t.index[key]
	if !ok {
		return nil, nil
	}
	f, err := os.Open(t.path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	if _, err := f.Seek(off, io.SeekStart); err != nil {
		return nil, err
	}
	line, err := bufio.NewReader(f).ReadBytes('\n')
	if err != nil && err != io.EOF {
		return nil, err
	}
	var r record
	return r.Versions, json.Unmarshal(line, &r)
}

// Merge stores incoming versions next to what the key already has and returns the result.
func (e *Engine) Merge(key string, incoming []Version) ([]Version, error) {
	e.mu.Lock()
	defer e.mu.Unlock()
	cur, err := e.getLocked(key)
	if err != nil {
		return nil, err
	}
	merged := Reconcile(cur, incoming)
	line, _ := json.Marshal(record{key, merged})
	if err := e.appendWAL(line); err != nil {
		return nil, err
	}
	e.mem[key] = merged
	if len(e.mem) >= e.flushAt {
		if err := e.flushLocked(); err != nil {
			return nil, err
		}
	}
	return merged, nil
}

func (e *Engine) Get(key string) ([]Version, error) {
	e.mu.RLock()
	defer e.mu.RUnlock()
	return e.getLocked(key)
}

func (e *Engine) getLocked(key string) ([]Version, error) {
	var found [][]Version
	if v, ok := e.mem[key]; ok {
		found = append(found, v)
	}
	for i := len(e.tables) - 1; i >= 0; i-- {
		t := e.tables[i]
		if !t.bloom.MayContain(key) {
			e.bloomSkips.Add(1)
			continue
		}
		v, err := t.get(key)
		if err != nil {
			return nil, err
		}
		if v == nil {
			e.bloomFP.Add(1)
			continue
		}
		found = append(found, v)
	}
	return Reconcile(found...), nil
}

func (e *Engine) Flush() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.flushLocked()
}

func (e *Engine) flushLocked() error {
	if len(e.mem) == 0 {
		return nil
	}
	t, err := e.writeTable(e.mem)
	if err != nil {
		return err
	}
	e.tables = append(e.tables, t)
	e.mem = map[string][]Version{}
	if err := e.wal.Truncate(0); err != nil {
		return err
	}
	e.flushes.Add(1)
	if len(e.tables) >= e.compactAt {
		return e.compactLocked()
	}
	return nil
}

func (e *Engine) writeTable(data map[string][]Version) (*sstable, error) {
	seq := e.nextSeq
	e.nextSeq++
	final := filepath.Join(e.dir, tableName(seq))
	tmp := final + ".tmp"
	f, err := os.Create(tmp)
	if err != nil {
		return nil, err
	}
	keys := slices.Sorted(func(yield func(string) bool) {
		for k := range data {
			if !yield(k) {
				return
			}
		}
	})
	w := bufio.NewWriter(f)
	for _, k := range keys {
		line, _ := json.Marshal(record{k, data[k]})
		w.Write(append(line, '\n'))
	}
	if err := w.Flush(); err != nil {
		f.Close()
		return nil, err
	}
	if err := f.Sync(); err != nil {
		f.Close()
		return nil, err
	}
	f.Close()
	if err := os.Rename(tmp, final); err != nil {
		return nil, err
	}
	// The caller empties the WAL next, so the new name must be on disk first.
	if err := syncDir(e.dir); err != nil {
		return nil, err
	}
	return loadTable(final)
}

func (e *Engine) Compact() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	return e.compactLocked()
}

// compactLocked merges every SSTable into one, dropping versions that a newer one
// has seen and tombstones older than tombstoneTTL (long enough for replicas to learn of the delete).
func (e *Engine) compactLocked() error {
	if len(e.tables) < 2 {
		return nil
	}
	all := map[string][]Version{}
	for _, t := range e.tables {
		for _, k := range t.keys {
			v, err := t.get(k)
			if err != nil {
				return err
			}
			all[k] = Reconcile(all[k], v)
		}
	}
	cutoff := time.Now().Add(-e.tombstoneTTL).UnixMilli()
	for k, vs := range all {
		vs = slices.DeleteFunc(vs, func(v Version) bool { return v.Deleted && v.TS < cutoff })
		if len(vs) == 0 {
			delete(all, k)
		} else {
			all[k] = vs
		}
	}
	old := e.tables
	t, err := e.writeTable(all)
	if err != nil {
		return err
	}
	e.tables = []*sstable{t}
	for _, o := range old {
		os.Remove(o.path)
	}
	e.compactions.Add(1)
	return nil
}

// Keys lists every key the node holds (memtable and SSTables).
func (e *Engine) Keys() []string {
	e.mu.RLock()
	defer e.mu.RUnlock()
	set := map[string]bool{}
	for k := range e.mem {
		set[k] = true
	}
	for _, t := range e.tables {
		for _, k := range t.keys {
			set[k] = true
		}
	}
	out := make([]string, 0, len(set))
	for k := range set {
		out = append(out, k)
	}
	sort.Strings(out)
	return out
}

func (e *Engine) Stats() Stats {
	e.mu.RLock()
	defer e.mu.RUnlock()
	s := Stats{MemtableKeys: len(e.mem), SSTables: len(e.tables), BloomSkips: e.bloomSkips.Load(),
		BloomFalsePos: e.bloomFP.Load(), Flushes: e.flushes.Load(), Compactions: e.compactions.Load()}
	for _, t := range e.tables {
		s.SSTableKeys = append(s.SSTableKeys, len(t.keys))
	}
	if fi, err := e.wal.Stat(); err == nil {
		s.WALBytes = fi.Size()
	}
	return s
}

// Wipe deletes everything (used by the demo "reset" button).
func (e *Engine) Wipe() error {
	e.mu.Lock()
	defer e.mu.Unlock()
	for _, t := range e.tables {
		os.Remove(t.path)
	}
	e.tables = nil
	e.mem = map[string][]Version{}
	return e.wal.Truncate(0)
}

func (e *Engine) Dir() string { return strings.TrimRight(e.dir, "/") }
