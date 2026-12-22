package main

import (
	"bytes"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync"
	"testing"
	"time"
)

func call(t *testing.T, h http.Handler, method, path string, body any) (int, map[string]any) {
	t.Helper()
	var r io.Reader
	if body != nil {
		b, _ := json.Marshal(body)
		r = bytes.NewReader(b)
	}
	req := httptest.NewRequest(method, path, r)
	req.Header.Set("Authorization", "Bearer k")
	w := httptest.NewRecorder()
	h.ServeHTTP(w, req)
	var out map[string]any
	json.Unmarshal(w.Body.Bytes(), &out)
	return w.Code, out
}

func TestSessionIsIdempotentOnMerchantRef(t *testing.T) {
	s := NewServer(Config{APIKey: "k", PublicURL: "http://x", FeePerMille: 15})
	h := s.Routes()
	c1, a := call(t, h, "POST", "/v1/sessions", map[string]any{"merchant_ref": "o1", "amount": 100000})
	c2, b := call(t, h, "POST", "/v1/sessions", map[string]any{"merchant_ref": "o1", "amount": 100000})
	if c1 != 201 || c2 != 200 || a["id"] != b["id"] {
		t.Fatalf("retry made a new session: %d %d %v %v", c1, c2, a["id"], b["id"])
	}
	c3, _ := call(t, h, "POST", "/v1/sessions", map[string]any{"merchant_ref": "o1", "amount": 5})
	if c3 != 409 {
		t.Fatalf("same ref, other amount: want 409, got %d", c3)
	}
}

func TestWebhookIsSignedAndRetried(t *testing.T) {
	var mu sync.Mutex
	var got []string
	tries := 0
	hook := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		b, _ := io.ReadAll(r.Body)
		mu.Lock()
		defer mu.Unlock()
		tries++
		if tries == 1 {
			w.WriteHeader(500) // first try fails, PSP must retry
			return
		}
		sig := r.Header.Get("Psp-Signature")
		var ts int64
		for _, p := range strings.Split(sig, ",") {
			if strings.HasPrefix(p, "t=") {
				json.Unmarshal([]byte(p[2:]), &ts)
			}
		}
		if Sign("sec", ts, b) != sig {
			t.Errorf("bad signature %q", sig)
		}
		got = append(got, string(b))
	}))
	defer hook.Close()
	s := NewServer(Config{APIKey: "k", WebhookSecret: "sec", PublicURL: "http://x", FeePerMille: 15})
	h := s.Routes()
	_, ss := call(t, h, "POST", "/v1/sessions", map[string]any{"merchant_ref": "o2", "amount": 200000, "webhook_url": hook.URL})
	if _, err := s.settle(ss["id"].(string), "success"); err != nil {
		t.Fatal(err)
	}
	deadline := time.Now().Add(4 * time.Second)
	for time.Now().Before(deadline) {
		mu.Lock()
		n := len(got)
		mu.Unlock()
		if n == 1 {
			break
		}
		time.Sleep(50 * time.Millisecond)
	}
	mu.Lock()
	defer mu.Unlock()
	if len(got) != 1 || !strings.Contains(got[0], "payment.succeeded") || tries != 2 {
		t.Fatalf("want one delivered event after a retry, got %d events in %d tries", len(got), tries)
	}
	_, st := call(t, h, "GET", "/v1/sessions/"+ss["id"].(string), nil)
	if st["fee"].(float64) != 3000 {
		t.Fatalf("fee: %v", st["fee"])
	}
}

func TestRefundCannotExceedPayment(t *testing.T) {
	s := NewServer(Config{APIKey: "k", PublicURL: "http://x", FeePerMille: 15})
	h := s.Routes()
	_, ss := call(t, h, "POST", "/v1/sessions", map[string]any{"merchant_ref": "o3", "amount": 50000})
	s.settle(ss["id"].(string), "success")
	c1, _ := call(t, h, "POST", "/v1/refunds", map[string]any{"session_id": ss["id"], "merchant_ref": "r1", "amount": 30000})
	c2, _ := call(t, h, "POST", "/v1/refunds", map[string]any{"session_id": ss["id"], "merchant_ref": "r1", "amount": 30000})
	c3, _ := call(t, h, "POST", "/v1/refunds", map[string]any{"session_id": ss["id"], "merchant_ref": "r2", "amount": 30000})
	if c1 != 201 || c2 != 200 || c3 != 409 {
		t.Fatalf("refunds: %d %d %d", c1, c2, c3)
	}
}
