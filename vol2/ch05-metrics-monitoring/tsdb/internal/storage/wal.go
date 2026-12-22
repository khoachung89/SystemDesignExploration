package storage

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"math"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"

	"github.com/khoachung89/systemdesignexploration/vol2/ch05/tsdb/internal/labels"
)

// The write-ahead log keeps samples that are still only in memory, so a crash
// does not lose the head. Each record is: length u32 | crc32 u32 | payload.
// A torn record at the end of the newest segment is ignored on replay.

var castagnoli = crc32.MakeTable(crc32.Castagnoli)

type walSegment struct {
	seq  int
	path string
	maxT int64
}

type wal struct {
	mu   sync.Mutex
	dir  string
	segs []*walSegment // closed segments, oldest first
	cur  *walSegment
	f    *os.File
	w    *bufio.Writer
}

func openWAL(dir string) (*wal, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	return &wal{dir: dir}, nil
}

func (l *wal) segmentFiles() ([]*walSegment, error) {
	ents, err := os.ReadDir(l.dir)
	if err != nil {
		return nil, err
	}
	var out []*walSegment
	for _, e := range ents {
		var seq int
		if _, err := fmt.Sscanf(e.Name(), "%08d.wal", &seq); err == nil {
			out = append(out, &walSegment{seq: seq, path: filepath.Join(l.dir, e.Name()), maxT: math.MinInt64})
		}
	}
	sort.Slice(out, func(i, j int) bool { return out[i].seq < out[j].seq })
	return out, nil
}

// replay feeds every stored batch to fn and then starts a fresh segment.
func (l *wal) replay(fn func([]walSample)) (records int, err error) {
	segs, err := l.segmentFiles()
	if err != nil {
		return 0, err
	}
	for _, s := range segs {
		f, err := os.Open(s.path)
		if err != nil {
			return records, err
		}
		r := bufio.NewReader(f)
		for {
			batch, err := readRecord(r)
			if err != nil {
				break // io.EOF or a torn tail
			}
			for _, x := range batch {
				if x.t > s.maxT {
					s.maxT = x.t
				}
			}
			fn(batch)
			records++
		}
		f.Close()
	}
	l.segs = segs
	return records, l.cut()
}

// cut closes the current segment and opens a new one.
func (l *wal) cut() error {
	if l.f != nil {
		l.w.Flush()
		l.f.Sync()
		l.f.Close()
		l.segs = append(l.segs, l.cur)
	}
	seq := 0
	if n := len(l.segs); n > 0 {
		seq = l.segs[n-1].seq + 1
	}
	p := filepath.Join(l.dir, fmt.Sprintf("%08d.wal", seq))
	f, err := os.OpenFile(p, os.O_CREATE|os.O_WRONLY|os.O_TRUNC, 0o644)
	if err != nil {
		return err
	}
	l.cur = &walSegment{seq: seq, path: p, maxT: math.MinInt64}
	l.f, l.w = f, bufio.NewWriterSize(f, 64<<10)
	return nil
}

type walSample struct {
	lset  labels.Labels
	mtype string
	t     int64
	v     float64
}

func (l *wal) log(batch []walSample) error {
	if len(batch) == 0 {
		return nil
	}
	var p []byte
	p = binary.AppendUvarint(p, uint64(len(batch)))
	for _, s := range batch {
		k := s.lset.Key()
		p = binary.AppendUvarint(p, uint64(len(k)))
		p = append(p, k...)
		p = binary.AppendUvarint(p, uint64(len(s.mtype)))
		p = append(p, s.mtype...)
		p = binary.BigEndian.AppendUint64(p, uint64(s.t))
		p = binary.BigEndian.AppendUint64(p, math.Float64bits(s.v))
	}
	l.mu.Lock()
	defer l.mu.Unlock()
	var hdr [8]byte
	binary.BigEndian.PutUint32(hdr[:4], uint32(len(p)))
	binary.BigEndian.PutUint32(hdr[4:], crc32.Checksum(p, castagnoli))
	l.w.Write(hdr[:])
	_, err := l.w.Write(p)
	for _, s := range batch {
		if s.t > l.cur.maxT {
			l.cur.maxT = s.t
		}
	}
	return err
}

func (l *wal) sync() error {
	l.mu.Lock()
	defer l.mu.Unlock()
	if err := l.w.Flush(); err != nil {
		return err
	}
	return l.f.Sync()
}

// rotate starts a new segment; truncate removes closed segments whose
// newest sample is already safe in a block.
func (l *wal) rotate() error {
	l.mu.Lock()
	defer l.mu.Unlock()
	return l.cut()
}

func (l *wal) truncate(before int64) int {
	l.mu.Lock()
	defer l.mu.Unlock()
	keep := l.segs[:0]
	removed := 0
	for _, s := range l.segs {
		if s.maxT < before {
			os.Remove(s.path)
			removed++
		} else {
			keep = append(keep, s)
		}
	}
	l.segs = keep
	return removed
}

func (l *wal) size() int64 {
	l.mu.Lock()
	defer l.mu.Unlock()
	var n int64
	for _, s := range append(append([]*walSegment{}, l.segs...), l.cur) {
		if fi, err := os.Stat(s.path); err == nil {
			n += fi.Size()
		}
	}
	return n + int64(l.w.Buffered())
}

func (l *wal) close() {
	l.mu.Lock()
	defer l.mu.Unlock()
	l.w.Flush()
	l.f.Sync()
	l.f.Close()
}

func readRecord(r *bufio.Reader) ([]walSample, error) {
	var hdr [8]byte
	if _, err := io.ReadFull(r, hdr[:]); err != nil {
		return nil, err
	}
	n := binary.BigEndian.Uint32(hdr[:4])
	if n > 64<<20 {
		return nil, errors.New("record too large")
	}
	p := make([]byte, n)
	if _, err := io.ReadFull(r, p); err != nil {
		return nil, err
	}
	if crc32.Checksum(p, castagnoli) != binary.BigEndian.Uint32(hdr[4:]) {
		return nil, errors.New("bad checksum")
	}
	cnt, k := binary.Uvarint(p)
	p = p[k:]
	out := make([]walSample, 0, cnt)
	for i := uint64(0); i < cnt; i++ {
		kl, k := binary.Uvarint(p)
		key := string(p[k : k+int(kl)])
		p = p[k+int(kl):]
		tl, k := binary.Uvarint(p)
		mt := string(p[k : k+int(tl)])
		p = p[k+int(tl):]
		t := int64(binary.BigEndian.Uint64(p))
		v := math.Float64frombits(binary.BigEndian.Uint64(p[8:]))
		p = p[16:]
		out = append(out, walSample{lset: parseKey(key), mtype: mt, t: t, v: v})
	}
	return out, nil
}

func parseKey(k string) labels.Labels {
	var ls labels.Labels
	for _, part := range strings.Split(k, "\xfe") {
		if part == "" {
			continue
		}
		nv := strings.SplitN(part, "\xff", 2)
		if len(nv) == 2 {
			ls = append(ls, labels.Label{Name: nv[0], Value: nv[1]})
		}
	}
	return ls
}
