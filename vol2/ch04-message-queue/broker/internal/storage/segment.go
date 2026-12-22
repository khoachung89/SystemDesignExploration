package storage

import (
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
)

// indexEvery: one index entry per this many bytes. A sparse index keeps memory
// small; a read jumps to the nearest entry before its offset and scans forward.
const indexEvery = 4096

type indexEntry struct {
	offset uint64
	pos    int64
}

// segment is one file named after the first offset it holds, e.g. 00000000000000001200.log.
type segment struct {
	base  uint64
	next  uint64 // offset the next appended record will get
	size  int64
	file  *os.File
	index []indexEntry
	since int64 // bytes written since the last index entry
}

func segName(dir string, base uint64) string {
	return filepath.Join(dir, fmt.Sprintf("%020d.log", base))
}

func openSegment(dir string, base uint64) (*segment, error) {
	f, err := os.OpenFile(segName(dir, base), os.O_CREATE|os.O_RDWR, 0o644)
	if err != nil {
		return nil, err
	}
	s := &segment{base: base, next: base, file: f}
	return s, s.recover()
}

// recover scans the file once to rebuild the index and find where valid data ends.
// A torn record at the tail (crash mid-write) is cut off.
func (s *segment) recover() error {
	data, err := io.ReadAll(s.file)
	if err != nil {
		return err
	}
	var pos int64
	for int(pos) < len(data) {
		r, n, err := decode(data[pos:])
		if err != nil {
			break
		}
		if pos == 0 || s.since >= indexEvery {
			s.index = append(s.index, indexEntry{r.Offset, pos})
			s.since = 0
		}
		s.next = r.Offset + 1
		pos += int64(n)
		s.since += int64(n)
	}
	if int(pos) != len(data) {
		if err := s.file.Truncate(pos); err != nil {
			return err
		}
	}
	s.size = pos
	_, err = s.file.Seek(pos, io.SeekStart)
	return err
}

func (s *segment) append(b []byte, offset uint64) error {
	if _, err := s.file.Write(b); err != nil {
		return err
	}
	if s.size == 0 || s.since >= indexEvery {
		s.index = append(s.index, indexEntry{offset, s.size})
		s.since = 0
	}
	s.size += int64(len(b))
	s.since += int64(len(b))
	s.next = offset + 1
	return nil
}

// read returns records with offset >= from, at most maxBytes of them (always at least one).
func (s *segment) read(from uint64, maxBytes int) ([]Record, int, error) {
	i := sort.Search(len(s.index), func(i int) bool { return s.index[i].offset > from }) - 1
	if i < 0 {
		i = 0
	}
	start := int64(0)
	if len(s.index) > 0 {
		start = s.index[i].pos
	}
	buf := make([]byte, s.size-start)
	if _, err := s.file.ReadAt(buf, start); err != nil && err != io.EOF {
		return nil, 0, err
	}
	var out []Record
	used := 0
	for p := 0; p < len(buf); {
		r, n, err := decode(buf[p:])
		if err != nil {
			return out, used, err
		}
		p += n
		if r.Offset < from {
			continue
		}
		if len(out) > 0 && used+n > maxBytes {
			break
		}
		out = append(out, r)
		used += n
	}
	return out, used, nil
}

// truncate drops every record with offset >= to.
func (s *segment) truncate(to uint64) error {
	recs, _, err := s.read(s.base, int(s.size)+1)
	if err != nil {
		return err
	}
	var keep int64
	for _, r := range recs {
		if r.Offset >= to {
			break
		}
		keep += int64(headerLen + bodyFixed + len(r.Key) + len(r.Value))
	}
	if err := s.file.Truncate(keep); err != nil {
		return err
	}
	s.index, s.since, s.size, s.next = nil, 0, 0, s.base
	if _, err := s.file.Seek(0, io.SeekStart); err != nil {
		return err
	}
	return s.recover()
}

func (s *segment) remove() error {
	s.file.Close()
	return os.Remove(s.file.Name())
}
