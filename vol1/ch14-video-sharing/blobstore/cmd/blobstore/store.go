package main

import (
	"bytes"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log"
	"net/http"
	"os"
	"path/filepath"
	"regexp"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"sd/ch14/blobstore/internal/sign"
)

type store struct {
	root       string
	secret     []byte
	notifyURL  string
	public     map[string]bool
	maxPart    int64
	uploadTTL  time.Duration
	httpClient *http.Client
	mu         sync.Mutex // guards complete(), so one upload id completes once
}

type upload struct {
	ID       string    `json:"id"`
	Bucket   string    `json:"bucket"`
	Key      string    `json:"key"`
	Created  time.Time `json:"created"`
	Expires  time.Time `json:"expires"`
	Complete bool      `json:"complete"`
}

var (
	bucketRe = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{1,40}$`)
	keyRe    = regexp.MustCompile(`^[A-Za-z0-9][A-Za-z0-9._/-]{0,300}$`)
	idRe     = regexp.MustCompile(`^[a-f0-9]{32}$`)
)

func validKey(k string) bool {
	return keyRe.MatchString(k) && !strings.Contains(k, "..") && !strings.Contains(k, "//")
}

func (s *store) init() error {
	return os.MkdirAll(filepath.Join(s.root, ".uploads"), 0o755)
}

func (s *store) objPath(bucket, key string) string {
	return filepath.Join(s.root, bucket, filepath.FromSlash(key))
}

func (s *store) uploadDir(id string) string { return filepath.Join(s.root, ".uploads", id) }

func (s *store) routes() http.Handler {
	m := http.NewServeMux()
	m.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { io.WriteString(w, "ok") })
	m.HandleFunc("GET /b/{bucket}/{key...}", s.getObject)
	m.HandleFunc("HEAD /b/{bucket}/{key...}", s.getObject)
	m.HandleFunc("PUT /b/{bucket}/{key...}", s.putObject)
	m.HandleFunc("DELETE /b/{bucket}/{key...}", s.deleteObject)
	m.HandleFunc("POST /uploads/{bucket}/{key...}", s.startUpload)
	m.HandleFunc("GET /uploads/{id}", s.uploadStatus)
	m.HandleFunc("PUT /uploads/{id}/parts/{n}", s.putPart)
	m.HandleFunc("POST /uploads/{id}/complete", s.completeUpload)
	m.HandleFunc("DELETE /uploads/{id}", s.abortUpload)
	return logRequests(cors(m))
}

func cors(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("access-control-allow-origin", "*")
		w.Header().Set("access-control-allow-methods", "GET, HEAD, PUT, POST, DELETE")
		w.Header().Set("access-control-allow-headers", "content-type, range")
		w.Header().Set("access-control-expose-headers", "etag, content-length, content-range")
		if r.Method == http.MethodOptions {
			w.WriteHeader(http.StatusNoContent)
			return
		}
		h.ServeHTTP(w, r)
	})
}

func logRequests(h http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		t := time.Now()
		sw := &statusWriter{ResponseWriter: w, code: 200}
		h.ServeHTTP(sw, r)
		if sw.code >= 400 {
			log.Printf("%s %s -> %d (%s)", r.Method, r.URL.Path, sw.code, time.Since(t).Round(time.Millisecond))
		}
	})
}

type statusWriter struct {
	http.ResponseWriter
	code int
}

func (w *statusWriter) WriteHeader(c int) { w.code = c; w.ResponseWriter.WriteHeader(c) }

func jsonOut(w http.ResponseWriter, code int, v any) {
	w.Header().Set("content-type", "application/json")
	w.WriteHeader(code)
	json.NewEncoder(w).Encode(v)
}

func fail(w http.ResponseWriter, code int, msg string) {
	jsonOut(w, code, map[string]string{"error": msg})
}

// authorize checks the presigned query, unless the bucket is public and the
// request only reads.
func (s *store) authorize(w http.ResponseWriter, r *http.Request, method, bucket, key string) bool {
	if !bucketRe.MatchString(bucket) || !validKey(key) {
		fail(w, 400, "bad bucket or key")
		return false
	}
	if (r.Method == http.MethodGet || r.Method == http.MethodHead) && s.public[bucket] {
		return true
	}
	if err := sign.Check(s.secret, method, bucket, key, r.URL.Query(), time.Now()); err != nil {
		fail(w, 403, err.Error())
		return false
	}
	return true
}

func (s *store) getObject(w http.ResponseWriter, r *http.Request) {
	bucket, key := r.PathValue("bucket"), r.PathValue("key")
	if !s.authorize(w, r, "GET", bucket, key) {
		return
	}
	f, err := os.Open(s.objPath(bucket, key))
	if err != nil {
		fail(w, 404, "no such object")
		return
	}
	defer f.Close()
	st, err := f.Stat()
	if err != nil || st.IsDir() {
		fail(w, 404, "no such object")
		return
	}
	w.Header().Set("content-type", contentType(key))
	w.Header().Set("etag", fmt.Sprintf(`"%x-%x"`, st.ModTime().UnixNano(), st.Size()))
	// ServeContent handles Range, If-None-Match and HEAD: players seek with Range.
	http.ServeContent(w, r, "", st.ModTime(), f)
}

func contentType(key string) string {
	switch strings.ToLower(filepath.Ext(key)) {
	case ".m3u8":
		return "application/vnd.apple.mpegurl"
	case ".ts":
		return "video/mp2t"
	case ".m4s":
		return "video/iso.segment"
	case ".mp4":
		return "video/mp4"
	case ".jpg", ".jpeg":
		return "image/jpeg"
	case ".png":
		return "image/png"
	case ".json":
		return "application/json"
	}
	return "application/octet-stream"
}

// writeAtomic writes to a temp file and renames, so a reader never sees half
// an object and a crashed upload leaves no garbage under the real key.
func writeAtomic(path string, r io.Reader, limit int64) (int64, error) {
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		return 0, err
	}
	tmp, err := os.CreateTemp(filepath.Dir(path), ".tmp-*")
	if err != nil {
		return 0, err
	}
	defer os.Remove(tmp.Name())
	var src io.Reader = r
	if limit > 0 {
		src = io.LimitReader(r, limit+1)
	}
	n, err := io.Copy(tmp, src)
	if err == nil && limit > 0 && n > limit {
		err = errTooBig
	}
	if cerr := tmp.Close(); err == nil {
		err = cerr
	}
	if err != nil {
		return n, err
	}
	return n, os.Rename(tmp.Name(), path)
}

var errTooBig = errors.New("too big")

func (s *store) putObject(w http.ResponseWriter, r *http.Request) {
	bucket, key := r.PathValue("bucket"), r.PathValue("key")
	if !s.authorize(w, r, "PUT", bucket, key) {
		return
	}
	n, err := writeAtomic(s.objPath(bucket, key), r.Body, 0)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	jsonOut(w, 200, map[string]any{"bucket": bucket, "key": key, "size": n})
}

func (s *store) deleteObject(w http.ResponseWriter, r *http.Request) {
	bucket, key := r.PathValue("bucket"), r.PathValue("key")
	if !s.authorize(w, r, "DELETE", bucket, key) {
		return
	}
	// A key ending in "/" style prefix is not allowed by keyRe, so to delete a
	// whole video folder the caller signs the folder name as the key.
	p := s.objPath(bucket, key)
	if err := os.RemoveAll(p); err != nil {
		fail(w, 500, err.Error())
		return
	}
	w.WriteHeader(204)
}

func newID() string {
	b := make([]byte, 16)
	rand.Read(b)
	return hex.EncodeToString(b)
}

func (s *store) readUpload(id string) (*upload, error) {
	if !idRe.MatchString(id) {
		return nil, os.ErrNotExist
	}
	b, err := os.ReadFile(filepath.Join(s.uploadDir(id), "upload.json"))
	if err != nil {
		return nil, err
	}
	u := &upload{}
	if err := json.Unmarshal(b, u); err != nil {
		return nil, err
	}
	if time.Now().After(u.Expires) {
		return nil, os.ErrNotExist
	}
	return u, nil
}

func (s *store) saveUpload(u *upload) error {
	b, _ := json.Marshal(u)
	_, err := writeAtomic(filepath.Join(s.uploadDir(u.ID), "upload.json"), bytes.NewReader(b), 0)
	return err
}

// startUpload needs a presigned POST for the final bucket/key. The returned
// upload id is itself the capability for sending parts: 128 random bits.
func (s *store) startUpload(w http.ResponseWriter, r *http.Request) {
	bucket, key := r.PathValue("bucket"), r.PathValue("key")
	if !s.authorize(w, r, "POST", bucket, key) {
		return
	}
	u := &upload{ID: newID(), Bucket: bucket, Key: key, Created: time.Now(), Expires: time.Now().Add(s.uploadTTL)}
	if err := os.MkdirAll(s.uploadDir(u.ID), 0o755); err != nil {
		fail(w, 500, err.Error())
		return
	}
	if err := s.saveUpload(u); err != nil {
		fail(w, 500, err.Error())
		return
	}
	jsonOut(w, 201, map[string]any{"upload_id": u.ID, "max_part_bytes": s.maxPart, "expires": u.Expires})
}

type partInfo struct {
	N    int   `json:"n"`
	Size int64 `json:"size"`
}

func (s *store) parts(id string) ([]partInfo, error) {
	entries, err := os.ReadDir(s.uploadDir(id))
	if err != nil {
		return nil, err
	}
	var out []partInfo
	for _, e := range entries {
		name := e.Name()
		if !strings.HasPrefix(name, "part-") {
			continue
		}
		n, err := strconv.Atoi(strings.TrimPrefix(name, "part-"))
		if err != nil {
			continue
		}
		info, err := e.Info()
		if err != nil {
			continue
		}
		out = append(out, partInfo{N: n, Size: info.Size()})
	}
	sort.Slice(out, func(i, j int) bool { return out[i].N < out[j].N })
	return out, nil
}

func (s *store) uploadStatus(w http.ResponseWriter, r *http.Request) {
	u, err := s.readUpload(r.PathValue("id"))
	if err != nil {
		fail(w, 404, "no such upload")
		return
	}
	ps, _ := s.parts(u.ID)
	jsonOut(w, 200, map[string]any{"upload_id": u.ID, "bucket": u.Bucket, "key": u.Key, "complete": u.Complete, "parts": ps})
}

func (s *store) putPart(w http.ResponseWriter, r *http.Request) {
	u, err := s.readUpload(r.PathValue("id"))
	if err != nil {
		fail(w, 404, "no such upload")
		return
	}
	if u.Complete {
		fail(w, 409, "upload already complete")
		return
	}
	n, err := strconv.Atoi(r.PathValue("n"))
	if err != nil || n < 1 || n > 10000 {
		fail(w, 400, "part number must be 1..10000")
		return
	}
	// Each part is written whole or not at all, so a retry after a dropped
	// connection simply overwrites it. That is what makes uploads resumable.
	size, err := writeAtomic(filepath.Join(s.uploadDir(u.ID), fmt.Sprintf("part-%05d", n)), r.Body, s.maxPart)
	if errors.Is(err, errTooBig) {
		fail(w, 413, fmt.Sprintf("part larger than %d bytes", s.maxPart))
		return
	}
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	jsonOut(w, 200, partInfo{N: n, Size: size})
}

func (s *store) completeUpload(w http.ResponseWriter, r *http.Request) {
	s.mu.Lock()
	defer s.mu.Unlock()
	u, err := s.readUpload(r.PathValue("id"))
	if err != nil {
		fail(w, 404, "no such upload")
		return
	}
	if u.Complete {
		jsonOut(w, 200, map[string]any{"bucket": u.Bucket, "key": u.Key, "already": true})
		return
	}
	var body struct {
		Parts int `json:"parts"`
	}
	json.NewDecoder(io.LimitReader(r.Body, 1<<10)).Decode(&body)
	ps, err := s.parts(u.ID)
	if err != nil || len(ps) == 0 {
		fail(w, 400, "no parts")
		return
	}
	// Parts must be 1..N with no gaps; the client says how many it sent.
	for i, p := range ps {
		if p.N != i+1 {
			fail(w, 400, fmt.Sprintf("missing part %d", i+1))
			return
		}
	}
	if body.Parts != 0 && body.Parts != len(ps) {
		fail(w, 400, fmt.Sprintf("have %d parts, client says %d", len(ps), body.Parts))
		return
	}
	pr, pw := io.Pipe()
	go func() {
		for _, p := range ps {
			f, err := os.Open(filepath.Join(s.uploadDir(u.ID), fmt.Sprintf("part-%05d", p.N)))
			if err != nil {
				pw.CloseWithError(err)
				return
			}
			_, err = io.Copy(pw, f)
			f.Close()
			if err != nil {
				pw.CloseWithError(err)
				return
			}
		}
		pw.Close()
	}()
	size, err := writeAtomic(s.objPath(u.Bucket, u.Key), pr, 0)
	if err != nil {
		fail(w, 500, err.Error())
		return
	}
	u.Complete = true
	s.saveUpload(u)
	for _, p := range ps {
		os.Remove(filepath.Join(s.uploadDir(u.ID), fmt.Sprintf("part-%05d", p.N)))
	}
	go s.notify(u.Bucket, u.Key, size)
	jsonOut(w, 200, map[string]any{"bucket": u.Bucket, "key": u.Key, "size": size, "parts": len(ps)})
}

func (s *store) abortUpload(w http.ResponseWriter, r *http.Request) {
	id := r.PathValue("id")
	if _, err := s.readUpload(id); err != nil {
		fail(w, 404, "no such upload")
		return
	}
	os.RemoveAll(s.uploadDir(id))
	w.WriteHeader(204)
}

// notify tells the API that an object landed, retrying for a while. The API
// treats the event as idempotent, so a duplicate does no harm.
func (s *store) notify(bucket, key string, size int64) {
	if s.notifyURL == "" {
		return
	}
	body, _ := json.Marshal(map[string]any{"event": "object.created", "bucket": bucket, "key": key, "size": size})
	delay := 500 * time.Millisecond
	for i := 0; i < 8; i++ {
		req, _ := http.NewRequest("POST", s.notifyURL, bytes.NewReader(body))
		req.Header.Set("content-type", "application/json")
		req.Header.Set("x-signature", sign.Query(s.secret, "EVENT", bucket, key, 5*time.Minute, time.Now()))
		resp, err := s.httpClient.Do(req)
		if err == nil {
			resp.Body.Close()
			if resp.StatusCode < 300 {
				return
			}
			err = fmt.Errorf("status %d", resp.StatusCode)
		}
		log.Printf("notify %s/%s failed (%v), retry in %s", bucket, key, err, delay)
		time.Sleep(delay)
		delay *= 2
	}
}

// sweepLoop removes multipart uploads that were never completed, like an S3
// lifecycle rule for incomplete uploads.
func (s *store) sweepLoop() {
	for {
		time.Sleep(10 * time.Minute)
		entries, _ := os.ReadDir(filepath.Join(s.root, ".uploads"))
		for _, e := range entries {
			if _, err := s.readUpload(e.Name()); errors.Is(err, os.ErrNotExist) {
				info, ierr := e.Info()
				if ierr == nil && time.Since(info.ModTime()) > time.Hour {
					os.RemoveAll(s.uploadDir(e.Name()))
				}
			}
		}
	}
}
