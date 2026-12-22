package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"
)

func setup(t *testing.T) (*server, *httptest.Server) {
	s := &server{root: t.TempDir(), secret: []byte("k"), maxBlock: 1 << 16}
	ts := httptest.NewServer(s.routes())
	t.Cleanup(ts.Close)
	return s, ts
}

func (s *server) url(base, method, hash string) string {
	exp := time.Now().Add(time.Minute).Unix()
	return fmt.Sprintf("%s/blocks/%s?exp=%d&sig=%s", base, hash, exp, s.mac(method, hash, exp))
}

func sum(b []byte) string { h := sha256.Sum256(b); return hex.EncodeToString(h[:]) }

func req(t *testing.T, method, url string, body []byte, hdr map[string]string) (*http.Response, []byte) {
	r, _ := http.NewRequest(method, url, bytes.NewReader(body))
	for k, v := range hdr {
		r.Header.Set(k, v)
	}
	tr := &http.Transport{DisableCompression: true}
	resp, err := (&http.Client{Transport: tr}).Do(r)
	if err != nil {
		t.Fatal(err)
	}
	b, _ := io.ReadAll(resp.Body)
	resp.Body.Close()
	return resp, b
}

func TestPutGetDedup(t *testing.T) {
	s, ts := setup(t)
	data := bytes.Repeat([]byte("hello rương "), 500)
	h := sum(data)
	if r, b := req(t, "PUT", s.url(ts.URL, "PUT", h), data, nil); r.StatusCode != 201 {
		t.Fatalf("put: %d %s", r.StatusCode, b)
	}
	if r, b := req(t, "PUT", s.url(ts.URL, "PUT", h), data, nil); r.StatusCode != 200 || !strings.Contains(string(b), `"existed":true`) {
		t.Fatalf("second put: %d %s", r.StatusCode, b)
	}
	r, b := req(t, "GET", s.url(ts.URL, "GET", h), nil, nil)
	if r.StatusCode != 200 || !bytes.Equal(b, data) {
		t.Fatalf("get plain: %d len %d", r.StatusCode, len(b))
	}
	r, b = req(t, "GET", s.url(ts.URL, "GET", h), nil, map[string]string{"accept-encoding": "gzip"})
	zr, _ := gzip.NewReader(bytes.NewReader(b))
	plain, _ := io.ReadAll(zr)
	if r.Header.Get("content-encoding") != "gzip" || !bytes.Equal(plain, data) || len(b) >= len(data)/4 {
		t.Fatalf("get gzip: %q compressed %d of %d", r.Header.Get("content-encoding"), len(b), len(data))
	}
}

func TestRejects(t *testing.T) {
	s, ts := setup(t)
	data := []byte("abc")
	wrong := sum([]byte("xyz"))
	if r, _ := req(t, "PUT", s.url(ts.URL, "PUT", wrong), data, nil); r.StatusCode != 400 {
		t.Fatalf("hash mismatch accepted: %d", r.StatusCode)
	}
	if r, _ := req(t, "PUT", ts.URL+"/blocks/"+sum(data), data, nil); r.StatusCode != 403 {
		t.Fatalf("unsigned put: %d", r.StatusCode)
	}
	if r, _ := req(t, "PUT", s.url(ts.URL, "GET", sum(data)), data, nil); r.StatusCode != 403 {
		t.Fatalf("GET signature used for PUT: %d", r.StatusCode)
	}
	big := make([]byte, 1<<17)
	if r, _ := req(t, "PUT", s.url(ts.URL, "PUT", sum(big)), big, nil); r.StatusCode != 413 {
		t.Fatalf("oversize: %d", r.StatusCode)
	}
	if r, _ := req(t, "POST", ts.URL+"/internal/missing", []byte(`{"hashes":[]}`), nil); r.StatusCode != 403 {
		t.Fatalf("internal without secret: %d", r.StatusCode)
	}
}

func TestMissingListDelete(t *testing.T) {
	s, ts := setup(t)
	a, b := []byte("block a"), []byte("block b")
	req(t, "PUT", s.url(ts.URL, "PUT", sum(a)), a, nil)
	sec := map[string]string{"x-internal-secret": "k"}
	_, out := req(t, "POST", ts.URL+"/internal/missing", []byte(fmt.Sprintf(`{"hashes":["%s","%s"]}`, sum(a), sum(b))), sec)
	if !strings.Contains(string(out), sum(b)) || strings.Contains(string(out), sum(a)) {
		t.Fatalf("missing: %s", out)
	}
	_, out = req(t, "GET", ts.URL+"/internal/list", nil, sec)
	if !strings.Contains(string(out), sum(a)) {
		t.Fatalf("list: %s", out)
	}
	_, out = req(t, "POST", ts.URL+"/internal/delete", []byte(fmt.Sprintf(`{"hashes":["%s"]}`, sum(a))), sec)
	if !strings.Contains(string(out), `"deleted":1`) {
		t.Fatalf("delete: %s", out)
	}
	if r, _ := req(t, "GET", s.url(ts.URL, "GET", sum(a)), nil, nil); r.StatusCode != 404 {
		t.Fatalf("deleted block still readable: %d", r.StatusCode)
	}
}
