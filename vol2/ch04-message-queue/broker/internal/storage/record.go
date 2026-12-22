// Package storage is the on-disk log of one partition: an append-only list of
// records split into segment files.
//
// One record on disk:
//
//	offset   uint64  absolute position in the partition
//	size     uint32  bytes after this field
//	crc      uint32  CRC-32C of everything after this field
//	time     int64   unix milliseconds, set by the leader
//	keyLen   uint16
//	key      []byte
//	value    []byte
package storage

import (
	"encoding/binary"
	"errors"
	"hash/crc32"
)

const headerLen = 8 + 4     // offset + size
const bodyFixed = 4 + 8 + 2 // crc + time + keyLen

var castagnoli = crc32.MakeTable(crc32.Castagnoli)

// ErrCorrupt means a record failed its checksum, usually a torn write at the end of a file.
var ErrCorrupt = errors.New("corrupt record")

type Record struct {
	Offset uint64 `json:"offset"`
	TimeMs int64  `json:"time_ms"`
	Key    string `json:"key,omitempty"`
	Value  string `json:"value"`
}

func encode(r Record) []byte {
	size := bodyFixed + len(r.Key) + len(r.Value)
	b := make([]byte, headerLen+size)
	binary.BigEndian.PutUint64(b[0:], r.Offset)
	binary.BigEndian.PutUint32(b[8:], uint32(size))
	binary.BigEndian.PutUint64(b[16:], uint64(r.TimeMs))
	binary.BigEndian.PutUint16(b[24:], uint16(len(r.Key)))
	copy(b[26:], r.Key)
	copy(b[26+len(r.Key):], r.Value)
	binary.BigEndian.PutUint32(b[12:], crc32.Checksum(b[16:], castagnoli))
	return b
}

// decode reads one record from the start of b and returns it with its length on disk.
func decode(b []byte) (Record, int, error) {
	if len(b) < headerLen+bodyFixed {
		return Record{}, 0, ErrCorrupt
	}
	size := int(binary.BigEndian.Uint32(b[8:]))
	if size < bodyFixed || len(b) < headerLen+size {
		return Record{}, 0, ErrCorrupt
	}
	body := b[headerLen+4 : headerLen+size]
	if crc32.Checksum(body, castagnoli) != binary.BigEndian.Uint32(b[12:]) {
		return Record{}, 0, ErrCorrupt
	}
	kl := int(binary.BigEndian.Uint16(b[24:]))
	if 26+kl > headerLen+size {
		return Record{}, 0, ErrCorrupt
	}
	return Record{
		Offset: binary.BigEndian.Uint64(b[0:]),
		TimeMs: int64(binary.BigEndian.Uint64(b[16:])),
		Key:    string(b[26 : 26+kl]),
		Value:  string(b[26+kl : headerLen+size]),
	}, headerLen + size, nil
}
