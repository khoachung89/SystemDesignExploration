// Package pack keeps many small chunks inside a few large append-only files.
//
// A file system is slow with millions of tiny files: each one costs an inode,
// a directory entry and a seek. Appending chunks to a "pack" file and keeping
// an in-memory index of (file, offset, length) turns every write into a
// sequential append and every read into one positioned read.
package pack

import (
	"bufio"
	"encoding/binary"
	"errors"
	"fmt"
	"hash/crc32"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"sync"
)

const (
	magic     = "HCR1"
	recPut    = 1
	recDelete = 2
	headerLen = 4 + 1 + 2 // magic, type, id length
)

var (
	ErrNotFound = errors.New("chunk not found")
	ErrCorrupt  = errors.New("chunk checksum mismatch")
)

type loc struct {
	pack int
	off  int64 // where the data starts
	size int32
	crc  uint32
}

type packFile struct {
	f       *os.File
	size    int64
	garbage int64 // bytes of records that are deleted or replaced
}

type Store struct {
	dir     string
	maxPack int64
	sync    bool

	mu    sync.RWMutex
	index map[string]loc
	packs map[int]*packFile
	cur   int
}

type Stats struct {
	Chunks       int   `json:"chunks"`
	LiveBytes    int64 `json:"live_bytes"`
	DiskBytes    int64 `json:"disk_bytes"`
	GarbageBytes int64 `json:"garbage_bytes"`
	Packs        int   `json:"packs"`
}

func packName(n int) string { return fmt.Sprintf("pack-%06d.dat", n) }

// Open loads every pack file and rebuilds the index by reading the records
// in order; the last record for an id wins.
func Open(dir string, maxPack int64, sync bool) (*Store, error) {
	if err := os.MkdirAll(dir, 0o755); err != nil {
		return nil, err
	}
	s := &Store{dir: dir, maxPack: maxPack, sync: sync, index: map[string]loc{}, packs: map[int]*packFile{}}
	names, _ := filepath.Glob(filepath.Join(dir, "pack-*.dat"))
	sort.Strings(names)
	for _, name := range names {
		var n int
		if _, err := fmt.Sscanf(filepath.Base(name), "pack-%06d.dat", &n); err != nil {
			continue
		}
		f, err := os.OpenFile(name, os.O_RDWR, 0o644)
		if err != nil {
			return nil, err
		}
		p := &packFile{f: f}
		s.packs[n] = p
		if err := s.scan(n, p); err != nil {
			return nil, fmt.Errorf("%s: %w", name, err)
		}
		if n > s.cur {
			s.cur = n
		}
	}
	if len(s.packs) == 0 {
		if err := s.newPack(1); err != nil {
			return nil, err
		}
	}
	return s, nil
}

func (s *Store) newPack(n int) error {
	f, err := os.OpenFile(filepath.Join(s.dir, packName(n)), os.O_RDWR|os.O_CREATE|os.O_EXCL, 0o644)
	if err != nil {
		return err
	}
	s.packs[n] = &packFile{f: f}
	s.cur = n
	return nil
}

func (s *Store) scan(n int, p *packFile) error {
	r := bufio.NewReaderSize(io.NewSectionReader(p.f, 0, 1<<62), 1<<20)
	var off int64
	for {
		hdr := make([]byte, headerLen)
		if _, err := io.ReadFull(r, hdr); err != nil {
			if err == io.EOF || err == io.ErrUnexpectedEOF {
				break // a torn write at the end is ignored and overwritten
			}
			return err
		}
		if string(hdr[:4]) != magic {
			break
		}
		idLen := int(binary.BigEndian.Uint16(hdr[5:7]))
		id := make([]byte, idLen)
		if _, err := io.ReadFull(r, id); err != nil {
			break
		}
		recStart := off
		off += int64(headerLen + idLen)
		if hdr[4] == recDelete {
			if old, ok := s.index[string(id)]; ok {
				s.packs[old.pack].garbage += recordLen(len(id), old.size)
				delete(s.index, string(id))
			}
			p.garbage += off - recStart
			continue
		}
		meta := make([]byte, 8)
		if _, err := io.ReadFull(r, meta); err != nil {
			off = recStart
			break
		}
		size := int32(binary.BigEndian.Uint32(meta[:4]))
		crc := binary.BigEndian.Uint32(meta[4:])
		if _, err := r.Discard(int(size)); err != nil {
			off = recStart
			break
		}
		if old, ok := s.index[string(id)]; ok {
			s.packs[old.pack].garbage += recordLen(len(id), old.size)
		}
		s.index[string(id)] = loc{pack: n, off: off + 8, size: size, crc: crc}
		off += 8 + int64(size)
	}
	p.size = off
	return p.f.Truncate(off)
}

func recordLen(idLen int, size int32) int64 { return int64(headerLen+idLen+8) + int64(size) }

func validID(id string) bool {
	if id == "" || len(id) > 200 || strings.ContainsAny(id, "/\\") {
		return false
	}
	return true
}

// Put appends a chunk. Writing the same id again replaces it.
func (s *Store) Put(id string, data []byte) error {
	if !validID(id) {
		return fmt.Errorf("invalid id")
	}
	crc := crc32.ChecksumIEEE(data)
	rec := make([]byte, 0, headerLen+len(id)+8+len(data))
	rec = append(rec, magic...)
	rec = append(rec, recPut)
	rec = binary.BigEndian.AppendUint16(rec, uint16(len(id)))
	rec = append(rec, id...)
	rec = binary.BigEndian.AppendUint32(rec, uint32(len(data)))
	rec = binary.BigEndian.AppendUint32(rec, crc)
	rec = append(rec, data...)

	s.mu.Lock()
	defer s.mu.Unlock()
	p := s.packs[s.cur]
	if p.size > 0 && p.size+int64(len(rec)) > s.maxPack {
		if err := s.newPack(s.cur + 1); err != nil {
			return err
		}
		p = s.packs[s.cur]
	}
	if _, err := p.f.WriteAt(rec, p.size); err != nil {
		return err
	}
	if s.sync {
		if err := p.f.Sync(); err != nil {
			return err
		}
	}
	if old, ok := s.index[id]; ok {
		s.packs[old.pack].garbage += recordLen(len(id), old.size)
	}
	s.index[id] = loc{pack: s.cur, off: p.size + int64(headerLen+len(id)+8), size: int32(len(data)), crc: crc}
	p.size += int64(len(rec))
	return nil
}

// Get reads a chunk and checks its CRC, so a flipped bit on disk is caught
// here instead of being handed to a user.
func (s *Store) Get(id string) ([]byte, error) {
	s.mu.RLock()
	l, ok := s.index[id]
	var f *os.File
	if ok {
		f = s.packs[l.pack].f
	}
	s.mu.RUnlock()
	if !ok {
		return nil, ErrNotFound
	}
	buf := make([]byte, l.size)
	if _, err := f.ReadAt(buf, l.off); err != nil {
		return nil, err
	}
	if crc32.ChecksumIEEE(buf) != l.crc {
		return nil, ErrCorrupt
	}
	return buf, nil
}

func (s *Store) Has(id string) bool {
	s.mu.RLock()
	defer s.mu.RUnlock()
	_, ok := s.index[id]
	return ok
}

// Delete appends a tombstone; the space comes back at compaction.
func (s *Store) Delete(id string) error {
	s.mu.Lock()
	defer s.mu.Unlock()
	old, ok := s.index[id]
	if !ok {
		return ErrNotFound
	}
	rec := append([]byte(magic), recDelete)
	rec = binary.BigEndian.AppendUint16(rec, uint16(len(id)))
	rec = append(rec, id...)
	p := s.packs[s.cur]
	if _, err := p.f.WriteAt(rec, p.size); err != nil {
		return err
	}
	if s.sync {
		p.f.Sync()
	}
	p.size += int64(len(rec))
	p.garbage += int64(len(rec))
	s.packs[old.pack].garbage += recordLen(len(id), old.size)
	delete(s.index, id)
	return nil
}

// Corrupt flips one byte of a stored chunk. Only for the lab.
func (s *Store) Corrupt(id string) error {
	s.mu.RLock()
	l, ok := s.index[id]
	var f *os.File
	if ok {
		f = s.packs[l.pack].f
	}
	s.mu.RUnlock()
	if !ok {
		return ErrNotFound
	}
	if l.size == 0 {
		return fmt.Errorf("empty chunk")
	}
	b := make([]byte, 1)
	pos := l.off + int64(l.size)/2
	f.ReadAt(b, pos)
	b[0] ^= 0xFF
	_, err := f.WriteAt(b, pos)
	return err
}

// List returns every chunk id and its size.
func (s *Store) List() map[string]int32 {
	s.mu.RLock()
	defer s.mu.RUnlock()
	out := make(map[string]int32, len(s.index))
	for id, l := range s.index {
		out[id] = l.size
	}
	return out
}

func (s *Store) Stats() Stats {
	s.mu.RLock()
	defer s.mu.RUnlock()
	st := Stats{Chunks: len(s.index), Packs: len(s.packs)}
	for _, l := range s.index {
		st.LiveBytes += int64(l.size)
	}
	for _, p := range s.packs {
		st.DiskBytes += p.size
		st.GarbageBytes += p.garbage
	}
	return st
}

// Compact rewrites every pack except the one being written into, keeping
// only live chunks, then removes the old files. Writes wait while it runs;
// a bigger system would compact one pack at a time in the background.
func (s *Store) Compact() (freed int64, err error) {
	s.mu.Lock()
	defer s.mu.Unlock()
	var old []int
	for n, p := range s.packs {
		if n != s.cur && p.garbage > 0 {
			old = append(old, n)
		}
	}
	if len(old) == 0 && s.packs[s.cur].garbage == 0 {
		return 0, nil
	}
	// The current pack is compacted too: seal it by starting a new one.
	if s.packs[s.cur].garbage > 0 {
		old = append(old, s.cur)
		if err := s.newPack(s.cur + 1); err != nil {
			return 0, err
		}
	}
	sort.Ints(old)
	isOld := map[int]bool{}
	before := int64(0)
	for _, n := range old {
		isOld[n] = true
		before += s.packs[n].size
	}
	ids := make([]string, 0)
	for id, l := range s.index {
		if isOld[l.pack] {
			ids = append(ids, id)
		}
	}
	sort.Strings(ids)
	cur := s.packs[s.cur]
	startCur := cur.size
	for _, id := range ids {
		l := s.index[id]
		data := make([]byte, l.size)
		if _, err := s.packs[l.pack].f.ReadAt(data, l.off); err != nil {
			return 0, err
		}
		rec := append([]byte(magic), recPut)
		rec = binary.BigEndian.AppendUint16(rec, uint16(len(id)))
		rec = append(rec, id...)
		rec = binary.BigEndian.AppendUint32(rec, uint32(l.size))
		rec = binary.BigEndian.AppendUint32(rec, l.crc) // keep the old CRC: a bad chunk stays detectably bad
		rec = append(rec, data...)
		if _, err := cur.f.WriteAt(rec, cur.size); err != nil {
			return 0, err
		}
		s.index[id] = loc{pack: s.cur, off: cur.size + int64(headerLen+len(id)+8), size: l.size, crc: l.crc}
		cur.size += int64(len(rec))
	}
	if err := cur.f.Sync(); err != nil {
		return 0, err
	}
	for _, n := range old {
		p := s.packs[n]
		p.f.Close()
		os.Remove(filepath.Join(s.dir, packName(n)))
		delete(s.packs, n)
	}
	return before - (cur.size - startCur), nil
}

func (s *Store) Close() {
	s.mu.Lock()
	defer s.mu.Unlock()
	for _, p := range s.packs {
		p.f.Close()
	}
}
