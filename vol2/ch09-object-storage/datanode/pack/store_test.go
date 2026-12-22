package pack

import (
	"bytes"
	"fmt"
	"os"
	"path/filepath"
	"testing"
)

func TestPutGetReplaceDelete(t *testing.T) {
	s, err := Open(t.TempDir(), 1<<20, false)
	if err != nil {
		t.Fatal(err)
	}
	s.Put("a", []byte("xin chao"))
	s.Put("b", []byte("tam biet"))
	s.Put("a", []byte("xin chao lan hai"))
	if got, _ := s.Get("a"); string(got) != "xin chao lan hai" {
		t.Fatalf("get a: %q", got)
	}
	if err := s.Delete("b"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get("b"); err != ErrNotFound {
		t.Fatalf("deleted chunk: %v", err)
	}
	if st := s.Stats(); st.Chunks != 1 || st.GarbageBytes == 0 {
		t.Fatalf("stats: %+v", st)
	}
}

func TestReopenRebuildsIndex(t *testing.T) {
	dir := t.TempDir()
	s, _ := Open(dir, 4096, true)
	for i := 0; i < 50; i++ {
		s.Put(fmt.Sprintf("c%02d", i), bytes.Repeat([]byte{byte(i)}, 300))
	}
	s.Delete("c07")
	s.Put("c08", []byte("moi"))
	s.Close()
	// A torn write at the end (crash mid-append) must be ignored.
	names, _ := filepath.Glob(filepath.Join(dir, "pack-*.dat"))
	f, _ := os.OpenFile(names[len(names)-1], os.O_APPEND|os.O_WRONLY, 0)
	f.Write([]byte("HCR1\x01\x00\x05ab"))
	f.Close()

	s2, err := Open(dir, 4096, true)
	if err != nil {
		t.Fatal(err)
	}
	if st := s2.Stats(); st.Chunks != 49 || st.Packs < 3 {
		t.Fatalf("stats after reopen: %+v", st)
	}
	if _, err := s2.Get("c07"); err != ErrNotFound {
		t.Fatal("c07 should stay deleted")
	}
	if got, _ := s2.Get("c08"); string(got) != "moi" {
		t.Fatalf("c08: %q", got)
	}
	if got, _ := s2.Get("c49"); !bytes.Equal(got, bytes.Repeat([]byte{49}, 300)) {
		t.Fatal("c49 wrong")
	}
	s2.Put("after", []byte("ok")) // appends after the truncated tail
	if got, _ := s2.Get("after"); string(got) != "ok" {
		t.Fatal("put after reopen")
	}
}

func TestCorruptionIsDetected(t *testing.T) {
	s, _ := Open(t.TempDir(), 1<<20, false)
	s.Put("x", []byte("du lieu quan trong"))
	if err := s.Corrupt("x"); err != nil {
		t.Fatal(err)
	}
	if _, err := s.Get("x"); err != ErrCorrupt {
		t.Fatalf("want ErrCorrupt, got %v", err)
	}
}

func TestCompactFreesSpaceAndKeepsData(t *testing.T) {
	dir := t.TempDir()
	s, _ := Open(dir, 8192, false)
	for i := 0; i < 40; i++ {
		s.Put(fmt.Sprintf("k%02d", i), bytes.Repeat([]byte{byte(i)}, 500))
	}
	for i := 0; i < 40; i += 2 {
		s.Delete(fmt.Sprintf("k%02d", i))
	}
	before := s.Stats()
	freed, err := s.Compact()
	if err != nil {
		t.Fatal(err)
	}
	after := s.Stats()
	if freed <= 0 || after.DiskBytes >= before.DiskBytes || after.GarbageBytes != 0 {
		t.Fatalf("freed=%d before=%+v after=%+v", freed, before, after)
	}
	for i := 1; i < 40; i += 2 {
		got, err := s.Get(fmt.Sprintf("k%02d", i))
		if err != nil || !bytes.Equal(got, bytes.Repeat([]byte{byte(i)}, 500)) {
			t.Fatalf("k%02d after compact: %v", i, err)
		}
	}
	s.Close()
	s2, _ := Open(dir, 8192, false)
	if st := s2.Stats(); st.Chunks != 20 {
		t.Fatalf("reopen after compact: %+v", st)
	}
}
