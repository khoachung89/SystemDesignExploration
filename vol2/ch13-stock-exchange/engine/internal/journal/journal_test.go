package journal

import (
	"encoding/json"
	"os"
	"path/filepath"
	"testing"
)

func entry(seq int64) Entry {
	e := Entry{Seq: seq, TS: seq * 10, Cmd: json.RawMessage(`{"type":"new"}`)}
	e.CRC = Sum(e)
	return e
}

func TestTornTailIsCut(t *testing.T) {
	p := filepath.Join(t.TempDir(), "j.log")
	j, got, err := Open(p, true)
	if err != nil || len(got) != 0 {
		t.Fatal(err)
	}
	if err := j.Append([]Entry{entry(1), entry(2), entry(3)}); err != nil {
		t.Fatal(err)
	}
	j.Close()
	// simulate a crash in the middle of writing entry 4
	f, _ := os.OpenFile(p, os.O_APPEND|os.O_WRONLY, 0)
	f.WriteString(`{"seq":4,"ts":40,"cmd":{"ty`)
	f.Close()
	j, got, err = Open(p, true)
	if err != nil || len(got) != 3 || j.Stats().Truncated == 0 {
		t.Fatalf("got %d entries, stats %+v, err %v", len(got), j.Stats(), err)
	}
	if err := j.Append([]Entry{entry(4)}); err != nil {
		t.Fatal(err)
	}
	j.Close()
	_, got, _ = Open(p, false)
	if len(got) != 4 {
		t.Fatalf("after repair: %d", len(got))
	}
}

func TestBadChecksumStopsReplay(t *testing.T) {
	p := filepath.Join(t.TempDir(), "j.log")
	j, _, _ := Open(p, false)
	bad := entry(2)
	bad.CRC++
	j.Append([]Entry{entry(1), bad, entry(3)})
	j.Close()
	_, got, _ := Open(p, false)
	if len(got) != 1 {
		t.Fatalf("want 1 good entry, got %d", len(got))
	}
}
