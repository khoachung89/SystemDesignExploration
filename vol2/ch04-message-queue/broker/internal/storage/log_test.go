package storage

import (
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestAppendReadAcrossSegments(t *testing.T) {
	dir := t.TempDir()
	l, err := Open(dir, Options{SegmentBytes: 1000, RetentionBytes: 1 << 30})
	if err != nil {
		t.Fatal(err)
	}
	for i := 0; i < 100; i++ {
		if _, err := l.Append([]string{fmt.Sprint(i)}, []string{fmt.Sprintf("value-%03d", i)}); err != nil {
			t.Fatal(err)
		}
	}
	if l.End() != 100 || l.Segments() < 3 {
		t.Fatalf("end %d segments %d", l.End(), l.Segments())
	}
	rs, err := l.Read(37, 100, 1<<20)
	if err != nil || len(rs) != 63 || rs[0].Value != "value-037" || rs[62].Offset != 99 {
		t.Fatalf("read: %v %d", err, len(rs))
	}
	rs, _ = l.Read(10, 15, 1<<20)
	if len(rs) != 5 {
		t.Fatalf("upTo not respected: %d", len(rs))
	}
}

func TestReopenAndTornTail(t *testing.T) {
	dir := t.TempDir()
	l, _ := Open(dir, Options{SegmentBytes: 1 << 20, RetentionBytes: 1 << 30})
	l.Append(nil, []string{"a", "b", "c"})
	l.Close()
	// Simulate a crash mid-write: half a record at the end of the file.
	f, _ := os.OpenFile(filepath.Join(dir, fmt.Sprintf("%020d.log", 0)), os.O_APPEND|os.O_WRONLY, 0)
	f.Write(encode(Record{Offset: 3, Value: "half written"})[:10])
	f.Close()
	l, err := Open(dir, Options{SegmentBytes: 1 << 20, RetentionBytes: 1 << 30})
	if err != nil || l.End() != 3 {
		t.Fatalf("recover: %v end %d", err, l.End())
	}
	l.Append(nil, []string{"d"})
	rs, _ := l.Read(0, 10, 1<<20)
	if len(rs) != 4 || rs[3].Value != "d" {
		t.Fatalf("after recover: %+v", rs)
	}
}

func TestRetentionAndTruncate(t *testing.T) {
	l, _ := Open(t.TempDir(), Options{SegmentBytes: 500, RetentionBytes: 1500})
	for i := 0; i < 200; i++ {
		l.Append(nil, []string{fmt.Sprintf("v%04d", i)})
	}
	if l.Start() == 0 || l.Bytes() > 2100 {
		t.Fatalf("retention: start %d bytes %d", l.Start(), l.Bytes())
	}
	if _, err := l.Read(0, 10, 100); err != ErrOutOfRange {
		t.Fatalf("expected out of range, got %v", err)
	}
	if err := l.Truncate(190); err != nil || l.End() != 190 {
		t.Fatalf("truncate: %v end %d", err, l.End())
	}
	l.Append(nil, []string{"new"})
	rs, _ := l.Read(189, 300, 1<<20)
	if len(rs) != 2 || rs[1].Offset != 190 || rs[1].Value != "new" {
		t.Fatalf("after truncate: %+v", rs)
	}
}

func TestCopiesKeepOffsets(t *testing.T) {
	leader, _ := Open(t.TempDir(), Options{SegmentBytes: 1 << 20, RetentionBytes: 1 << 30})
	follower, _ := Open(t.TempDir(), Options{SegmentBytes: 1 << 20, RetentionBytes: 1 << 30})
	leader.Append([]string{"k1", "k2"}, []string{"x", "y"})
	rs, _ := leader.Read(0, leader.End(), 1<<20)
	if err := follower.AppendCopies(rs); err != nil {
		t.Fatal(err)
	}
	if err := follower.AppendCopies(rs); err == nil {
		t.Fatal("expected gap error when copying the same records twice")
	}
	got, _ := follower.Read(0, 10, 1<<20)
	if got[1].Key != "k2" || got[1].TimeMs != rs[1].TimeMs {
		t.Fatalf("copy changed record: %+v", got[1])
	}
}
