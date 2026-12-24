package main

import (
	"bytes"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"sd/ch14/blobstore/internal/sign"
)

func newTest(t *testing.T) (*store, *httptest.Server) {
	s := &store{root: t.TempDir(), secret: []byte("k"), public: map[string]bool{"processed": true},
		maxPart: 1 << 20, uploadTTL: time.Hour, httpClient: http.DefaultClient}
	if err := s.init(); err != nil {
		t.Fatal(err)
	}
	srv := httptest.NewServer(s.routes())
	t.Cleanup(srv.Close)
	return s, srv
}

func do(t *testing.T, method, url string, body []byte) (int, map[string]any) {
	req, _ := http.NewRequest(method, url, bytes.NewReader(body))
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	defer resp.Body.Close()
	b, _ := io.ReadAll(resp.Body)
	m := map[string]any{}
	json.Unmarshal(b, &m)
	if len(m) == 0 {
		m["raw"] = string(b)
	}
	return resp.StatusCode, m
}

func TestResumableUpload(t *testing.T) {
	s, srv := newTest(t)
	q := sign.Query(s.secret, "POST", "raw", "v/1/source.mp4", time.Minute, time.Now())
	code, m := do(t, "POST", srv.URL+"/uploads/raw/v/1/source.mp4?"+q, nil)
	if code != 201 {
		t.Fatalf("start: %d %v", code, m)
	}
	id := m["upload_id"].(string)
	// Send parts out of order, one of them twice (a retry).
	parts := [][]byte{bytes.Repeat([]byte("a"), 1000), bytes.Repeat([]byte("b"), 1000), []byte("tail")}
	for _, n := range []int{3, 1, 1, 2} {
		if code, m := do(t, "PUT", fmt.Sprintf("%s/uploads/%s/parts/%d", srv.URL, id, n), parts[n-1]); code != 200 {
			t.Fatalf("part %d: %d %v", n, code, m)
		}
	}
	_, st := do(t, "GET", srv.URL+"/uploads/"+id, nil)
	if len(st["parts"].([]any)) != 3 {
		t.Fatalf("status: %v", st)
	}
	if code, m := do(t, "POST", srv.URL+"/uploads/"+id+"/complete", []byte(`{"parts":3}`)); code != 200 || m["size"].(float64) != 2004 {
		t.Fatalf("complete: %d %v", code, m)
	}
	// Completing twice is harmless.
	if code, m := do(t, "POST", srv.URL+"/uploads/"+id+"/complete", nil); code != 200 || m["already"] != true {
		t.Fatalf("second complete: %d %v", code, m)
	}
	// raw is private: no signature, no read.
	if code, _ := do(t, "GET", srv.URL+"/b/raw/v/1/source.mp4", nil); code != 403 {
		t.Fatalf("unsigned read of private bucket: %d", code)
	}
	g := sign.Query(s.secret, "GET", "raw", "v/1/source.mp4", time.Minute, time.Now())
	_, got := do(t, "GET", srv.URL+"/b/raw/v/1/source.mp4?"+g, nil)
	if want := string(bytes.Join(parts, nil)); got["raw"] != want {
		t.Fatalf("content mismatch")
	}
}

func TestMissingPartAndLimits(t *testing.T) {
	s, srv := newTest(t)
	q := sign.Query(s.secret, "POST", "raw", "x.bin", time.Minute, time.Now())
	_, m := do(t, "POST", srv.URL+"/uploads/raw/x.bin?"+q, nil)
	id := m["upload_id"].(string)
	do(t, "PUT", srv.URL+"/uploads/"+id+"/parts/1", []byte("a"))
	do(t, "PUT", srv.URL+"/uploads/"+id+"/parts/3", []byte("c"))
	if code, m := do(t, "POST", srv.URL+"/uploads/"+id+"/complete", nil); code != 400 || !strings.Contains(m["error"].(string), "missing part 2") {
		t.Fatalf("gap accepted: %d %v", code, m)
	}
	if code, _ := do(t, "PUT", srv.URL+"/uploads/"+id+"/parts/2", make([]byte, 2<<20)); code != 413 {
		t.Fatalf("oversize part: %d", code)
	}
	if code, _ := do(t, "POST", srv.URL+"/uploads/raw/x.bin", nil); code != 403 {
		t.Fatalf("unsigned start: %d", code)
	}
	if code, _ := do(t, "PUT", srv.URL+"/b/raw/..%2Fetc?"+q, nil); code != 400 && code != 403 && code != 404 {
		t.Fatalf("traversal: %d", code)
	}
}

func TestLostEventIsSentAgain(t *testing.T) {
	s, _ := newTest(t)
	var up atomic.Bool
	var got atomic.Int32
	api := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if !up.Load() {
			w.WriteHeader(503)
			return
		}
		got.Add(1)
	}))
	defer api.Close()
	s.notifyURL = api.URL
	if _, err := writeAtomic(s.objPath("raw", "v/7/source.mp4"), strings.NewReader("film"), 0); err != nil {
		t.Fatal(err)
	}
	// Past its expiry on purpose: an event still owed must not expire.
	u := &upload{ID: newID(), Bucket: "raw", Key: "v/7/source.mp4", Expires: time.Now().Add(-time.Hour), Complete: true}
	if err := s.saveUpload(u); err != nil {
		t.Fatal(err)
	}
	s.resendOwed()
	if u, err := s.loadUpload(u.ID); err != nil || u.Notified {
		t.Fatalf("API was down, yet the event counts as delivered: %+v %v", u, err)
	}
	up.Store(true)
	s.resendOwed()
	s.resendOwed()
	if u, err := s.loadUpload(u.ID); err != nil || !u.Notified || got.Load() != 1 {
		t.Fatalf("want one delivery, got %d: %+v %v", got.Load(), u, err)
	}
}

func TestPublicRangeRead(t *testing.T) {
	s, srv := newTest(t)
	q := sign.Query(s.secret, "PUT", "processed", "v/1/720/seg_000.ts", time.Minute, time.Now())
	do(t, "PUT", srv.URL+"/b/processed/v/1/720/seg_000.ts?"+q, []byte("0123456789"))
	req, _ := http.NewRequest("GET", srv.URL+"/b/processed/v/1/720/seg_000.ts", nil)
	req.Header.Set("range", "bytes=2-4")
	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	if resp.StatusCode != 206 || string(b) != "234" || resp.Header.Get("content-type") != "video/mp2t" {
		t.Fatalf("range: %d %q %s", resp.StatusCode, b, resp.Header.Get("content-type"))
	}
}
