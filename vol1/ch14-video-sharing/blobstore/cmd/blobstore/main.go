// blobstore is a tiny object store, written so the chapter can show the ideas
// behind S3-style storage without an external service:
//
//   - buckets of objects addressed by key, stored as files on a volume
//   - presigned URLs: the API signs, the browser uploads straight here, so big
//     video bytes never pass through the API servers
//   - resumable multipart upload: parts can arrive in any order, in parallel,
//     and a client can ask which parts already arrived and send only the rest
//   - an event notification when an upload completes (like S3 → SQS/webhook)
//   - public, range-capable reads for the "processed" bucket, which a CDN in
//     front can cache
package main

import (
	"log"
	"net/http"
	"os"
	"strconv"
	"time"
)

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func main() {
	maxPart, _ := strconv.ParseInt(env("MAX_PART_MB", "16"), 10, 64)
	s := &store{
		root:       env("DATA_DIR", "/data"),
		secret:     []byte(env("SIGNING_SECRET", "dev-secret-change-me")),
		notifyURL:  os.Getenv("NOTIFY_URL"),
		public:     map[string]bool{env("PUBLIC_BUCKET", "processed"): true},
		maxPart:    maxPart << 20,
		uploadTTL:  24 * time.Hour,
		httpClient: &http.Client{Timeout: 10 * time.Second},
	}
	if err := s.init(); err != nil {
		log.Fatal(err)
	}
	go s.sweepLoop()
	if s.notifyURL != "" {
		go s.resendLoop()
	}
	addr := env("LISTEN", ":9000")
	log.Printf("blobstore on %s, data in %s", addr, s.root)
	srv := &http.Server{Addr: addr, Handler: s.routes(), ReadHeaderTimeout: 10 * time.Second}
	log.Fatal(srv.ListenAndServe())
}
