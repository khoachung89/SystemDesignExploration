package main

import (
	"bytes"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"testing"
)

func post(t *testing.T, h http.Handler, path, key, body string) (int, map[string]any) {
	t.Helper()
	req := httptest.NewRequest("POST", path, bytes.NewBufferString(body))
	if key != "" {
		req.Header.Set("Idempotency-Key", key)
	}
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	var out map[string]any
	json.Unmarshal(rec.Body.Bytes(), &out)
	return rec.Code, out
}

func TestIdempotencyKeyStopsDoubleSend(t *testing.T) {
	s := newServer("")
	s.cfg["push"].LatencyMs = 0
	c1, a := post(t, s, "/push/send", "k1", `{"to":"tok-1","title":"t","body":"b"}`)
	c2, b := post(t, s, "/push/send", "k1", `{"to":"tok-1","title":"t","body":"b"}`)
	if c1 != 202 || c2 != 200 || a["id"] != b["id"] || b["duplicate"] != true {
		t.Fatalf("got %d %v / %d %v", c1, a, c2, b)
	}
	if n := len(s.inbox["tok-1"]); n != 1 {
		t.Fatalf("inbox has %d messages, want 1", n)
	}
}

func TestErrorsByChannel(t *testing.T) {
	s := newServer("")
	for _, ch := range channels {
		s.cfg[ch].LatencyMs = 0
	}
	if c, _ := post(t, s, "/push/send", "", `{"to":"dead-x"}`); c != 410 {
		t.Fatalf("dead token: %d", c)
	}
	if c, _ := post(t, s, "/sms/send", "", `{"to":"0900"}`); c != 400 {
		t.Fatalf("bad phone: %d", c)
	}
	s.cfg["email"].Down = true
	if c, _ := post(t, s, "/email/send", "", `{"to":"a@b"}`); c != 503 {
		t.Fatalf("down: %d", c)
	}
	s.cfg["sms"].RatePerS = 1
	post(t, s, "/sms/send", "", `{"to":"+8490000000"}`)
	if c, _ := post(t, s, "/sms/send", "", `{"to":"+8490000000"}`); c != 429 {
		t.Fatalf("throttle: %d", c)
	}
}
