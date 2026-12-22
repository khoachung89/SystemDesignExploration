// Package sign makes and checks short-lived signed URLs, the same idea as
// S3 presigned URLs: whoever holds the secret (the API, the workers) can
// hand a browser permission for exactly one method on exactly one object
// until a deadline, without giving it any credentials.
package sign

import (
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"fmt"
	"net/url"
	"strconv"
	"time"
)

func mac(secret []byte, method, bucket, key string, exp int64) string {
	h := hmac.New(sha256.New, secret)
	fmt.Fprintf(h, "%s\n%s\n%s\n%d", method, bucket, key, exp)
	return hex.EncodeToString(h.Sum(nil))
}

// Query returns "exp=...&sig=..." for method on bucket/key, valid for ttl.
func Query(secret []byte, method, bucket, key string, ttl time.Duration, now time.Time) string {
	exp := now.Add(ttl).Unix()
	v := url.Values{}
	v.Set("exp", strconv.FormatInt(exp, 10))
	v.Set("sig", mac(secret, method, bucket, key, exp))
	return v.Encode()
}

// Check verifies exp and sig from a request's query.
func Check(secret []byte, method, bucket, key string, q url.Values, now time.Time) error {
	exp, err := strconv.ParseInt(q.Get("exp"), 10, 64)
	if err != nil {
		return fmt.Errorf("missing exp")
	}
	if now.Unix() > exp {
		return fmt.Errorf("link expired")
	}
	want := mac(secret, method, bucket, key, exp)
	if !hmac.Equal([]byte(want), []byte(q.Get("sig"))) {
		return fmt.Errorf("bad signature")
	}
	return nil
}
