package sign

import (
	"net/url"
	"testing"
	"time"
)

func TestRoundTrip(t *testing.T) {
	s := []byte("secret")
	now := time.Unix(1_000_000, 0)
	q, _ := url.ParseQuery(Query(s, "POST", "raw", "v/1.mp4", time.Minute, now))
	if err := Check(s, "POST", "raw", "v/1.mp4", q, now.Add(30*time.Second)); err != nil {
		t.Fatal(err)
	}
	if Check(s, "POST", "raw", "v/1.mp4", q, now.Add(2*time.Minute)) == nil {
		t.Fatal("expired link accepted")
	}
	if Check(s, "PUT", "raw", "v/1.mp4", q, now) == nil {
		t.Fatal("other method accepted")
	}
	if Check(s, "POST", "raw", "v/2.mp4", q, now) == nil {
		t.Fatal("other key accepted")
	}
	if Check([]byte("other"), "POST", "raw", "v/1.mp4", q, now) == nil {
		t.Fatal("other secret accepted")
	}
}
