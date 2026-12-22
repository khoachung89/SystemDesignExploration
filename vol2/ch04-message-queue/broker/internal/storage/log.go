package storage

import (
	"errors"
	"os"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

// ErrOutOfRange: the asked offset was deleted by retention or does not exist yet.
var ErrOutOfRange = errors.New("offset out of range")

type Options struct {
	SegmentBytes   int64 // start a new file after this many bytes
	RetentionBytes int64 // delete the oldest files once the partition is larger
}

// Log is one partition's data on one broker.
type Log struct {
	mu   sync.RWMutex
	dir  string
	opt  Options
	segs []*segment // oldest first; the last one takes appends
}

func Open(dir string, opt Options) (*Log, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	names, _ := filepath.Glob(filepath.Join(dir, "*.log"))
	var bases []uint64
	for _, n := range names {
		b, err := strconv.ParseUint(strings.TrimSuffix(filepath.Base(n), ".log"), 10, 64)
		if err == nil {
			bases = append(bases, b)
		}
	}
	sort.Slice(bases, func(i, j int) bool { return bases[i] < bases[j] })
	if len(bases) == 0 {
		bases = []uint64{0}
	}
	l := &Log{dir: dir, opt: opt}
	for _, b := range bases {
		s, err := openSegment(dir, b)
		if err != nil {
			return nil, err
		}
		l.segs = append(l.segs, s)
	}
	return l, nil
}

// End is the log end offset (LEO): the offset the next record will get.
func (l *Log) End() uint64 {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.segs[len(l.segs)-1].next
}

// Start is the oldest offset still on disk.
func (l *Log) Start() uint64 {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.segs[0].base
}

func (l *Log) Segments() int {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return len(l.segs)
}

func (l *Log) Bytes() int64 {
	l.mu.RLock()
	defer l.mu.RUnlock()
	var n int64
	for _, s := range l.segs {
		n += s.size
	}
	return n
}

// Append gives the records consecutive offsets (the leader's job) and writes them.
func (l *Log) Append(keys, values []string) (uint64, error) {
	l.mu.Lock()
	defer l.mu.Unlock()
	first := l.segs[len(l.segs)-1].next
	now := time.Now().UnixMilli()
	for i := range values {
		r := Record{Offset: first + uint64(i), TimeMs: now, Value: values[i]}
		if keys != nil {
			r.Key = keys[i]
		}
		if err := l.write(r); err != nil {
			return first, err
		}
	}
	return first, nil
}

// AppendCopies writes records copied from the leader, keeping their offsets and times.
func (l *Log) AppendCopies(rs []Record) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, r := range rs {
		if r.Offset != l.segs[len(l.segs)-1].next {
			return errors.New("replica offset gap")
		}
		if err := l.write(r); err != nil {
			return err
		}
	}
	return nil
}

func (l *Log) write(r Record) error {
	cur := l.segs[len(l.segs)-1]
	if cur.size >= l.opt.SegmentBytes {
		s, err := openSegment(l.dir, cur.next)
		if err != nil {
			return err
		}
		l.segs = append(l.segs, s)
		cur = s
		l.retain()
	}
	return cur.append(encode(r), r.Offset)
}

// retain deletes whole old files; it never splits one, so a little more than
// RetentionBytes can stay on disk.
func (l *Log) retain() {
	for len(l.segs) > 1 {
		var total int64
		for _, s := range l.segs {
			total += s.size
		}
		if total <= l.opt.RetentionBytes {
			return
		}
		l.segs[0].remove()
		l.segs = l.segs[1:]
	}
}

// Read returns records from offset `from`, stopping before `upTo` and after about maxBytes.
func (l *Log) Read(from, upTo uint64, maxBytes int) ([]Record, error) {
	l.mu.RLock()
	defer l.mu.RUnlock()
	if from < l.segs[0].base || from > l.segs[len(l.segs)-1].next {
		return nil, ErrOutOfRange
	}
	var out []Record
	used := 0
	for _, s := range l.segs {
		if s.next <= from || from >= upTo {
			continue
		}
		rs, n, err := s.read(from, maxBytes-used)
		if err != nil && len(rs) == 0 {
			return out, err
		}
		for _, r := range rs {
			if r.Offset >= upTo {
				return out, nil
			}
			out = append(out, r)
			from = r.Offset + 1
		}
		used += n
		if used >= maxBytes {
			break
		}
	}
	return out, nil
}

// Truncate drops records from offset `to` on. A follower does this when it
// rejoins, so it never keeps records the new leader does not have.
func (l *Log) Truncate(to uint64) error {
	l.mu.Lock()
	defer l.mu.Unlock()
	for len(l.segs) > 1 && l.segs[len(l.segs)-1].base >= to {
		l.segs[len(l.segs)-1].remove()
		l.segs = l.segs[:len(l.segs)-1]
	}
	if to < l.segs[0].base {
		to = l.segs[0].base
	}
	return l.segs[len(l.segs)-1].truncate(to)
}

// Sync flushes the newest file to disk. Older files were synced when they rolled... or
// will be by the OS; the copies on other brokers are what really protect the data.
func (l *Log) Sync() error {
	l.mu.RLock()
	defer l.mu.RUnlock()
	return l.segs[len(l.segs)-1].file.Sync()
}

func (l *Log) Close() {
	l.mu.Lock()
	defer l.mu.Unlock()
	for _, s := range l.segs {
		s.file.Sync()
		s.file.Close()
	}
}
