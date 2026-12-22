// Package journal is the append-only file of sequenced commands. One line per
// command, each carrying its own CRC, so a write torn by a crash is detected
// and cut off on the next start instead of being replayed as garbage.
package journal

import (
	"bufio"
	"encoding/json"
	"errors"
	"fmt"
	"hash/crc32"
	"os"
	"sync"
	"time"
)

type Entry struct {
	Seq int64           `json:"seq"`
	TS  int64           `json:"ts"`
	Cmd json.RawMessage `json:"cmd"`
	CRC uint32          `json:"crc"`
}

func Sum(e Entry) uint32 {
	h := crc32.NewIEEE()
	fmt.Fprintf(h, "%d|%d|", e.Seq, e.TS)
	h.Write(e.Cmd)
	return h.Sum32()
}

type Stats struct {
	Batches   int64   `json:"batches"`
	Entries   int64   `json:"entries"`
	AvgBatch  float64 `json:"avg_batch"`
	AvgSyncUS float64 `json:"avg_sync_us"`
	Bytes     int64   `json:"bytes"`
	Fsync     bool    `json:"fsync"`
	Truncated int64   `json:"truncated_bytes_on_open"`
}

type Journal struct {
	mu      sync.Mutex
	path    string
	f       *os.File
	fsync   bool
	stats   Stats
	syncSum time.Duration
}

// Open reads every valid entry and cuts the file after the last good one.
func Open(path string, fsync bool) (*Journal, []Entry, error) {
	f, err := os.OpenFile(path, os.O_RDWR|os.O_CREATE, 0o644)
	if err != nil {
		return nil, nil, err
	}
	var out []Entry
	var good int64
	sc := bufio.NewScanner(f)
	sc.Buffer(make([]byte, 1<<20), 1<<24)
	for sc.Scan() {
		line := sc.Bytes()
		var e Entry
		if json.Unmarshal(line, &e) != nil || Sum(e) != e.CRC || e.Seq != int64(len(out))+1 {
			break
		}
		out = append(out, e)
		good += int64(len(line)) + 1
	}
	st, _ := f.Stat()
	j := &Journal{path: path, f: f, fsync: fsync}
	j.stats.Fsync = fsync
	if st.Size() > good {
		j.stats.Truncated = st.Size() - good
		if err := f.Truncate(good); err != nil {
			return nil, nil, err
		}
	}
	if _, err := f.Seek(good, 0); err != nil {
		return nil, nil, err
	}
	j.stats.Bytes = good
	return j, out, nil
}

// Append writes a batch with one write call and (optionally) one fsync. This
// is group commit: many orders share the cost of a single disk flush.
func (j *Journal) Append(batch []Entry) error {
	if len(batch) == 0 {
		return nil
	}
	var buf []byte
	for _, e := range batch {
		b, err := json.Marshal(e)
		if err != nil {
			return err
		}
		buf = append(append(buf, b...), '\n')
	}
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.f == nil {
		return errors.New("journal closed")
	}
	if _, err := j.f.Write(buf); err != nil {
		return err
	}
	if j.fsync {
		t := time.Now()
		if err := j.f.Sync(); err != nil {
			return err
		}
		j.syncSum += time.Since(t)
	}
	j.stats.Batches++
	j.stats.Entries += int64(len(batch))
	j.stats.Bytes += int64(len(buf))
	return nil
}

// Reset empties the journal (lab reset, or a node that must re-copy its leader).
func (j *Journal) Reset() error {
	j.mu.Lock()
	defer j.mu.Unlock()
	if err := j.f.Truncate(0); err != nil {
		return err
	}
	_, err := j.f.Seek(0, 0)
	j.stats = Stats{Fsync: j.fsync}
	j.syncSum = 0
	return err
}

func (j *Journal) Stats() Stats {
	j.mu.Lock()
	defer j.mu.Unlock()
	s := j.stats
	if s.Batches > 0 {
		s.AvgBatch = float64(s.Entries) / float64(s.Batches)
		s.AvgSyncUS = float64(j.syncSum.Microseconds()) / float64(s.Batches)
	}
	return s
}

func (j *Journal) Close() error {
	j.mu.Lock()
	defer j.mu.Unlock()
	if j.f == nil {
		return nil
	}
	err := j.f.Close()
	j.f = nil
	return err
}
