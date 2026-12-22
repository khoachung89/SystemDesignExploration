// Command fleet runs several pretend service instances in one process. Each
// instance has its own port and exposes /metrics in the plain-text format
// that the collector scrapes. A control port lets the UI break them on purpose.
package main

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"log"
	"math"
	"math/rand"
	"net"
	"net/http"
	"os"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"
)

var buckets = []float64{0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5}

type serviceSpec struct {
	rps    float64 // per instance
	median float64 // seconds
	routes []string
	memMB  float64
}

var specs = map[string]serviceSpec{
	"checkout": {rps: 12, median: 0.08, routes: []string{"/cart", "/pay"}, memMB: 180},
	"search":   {rps: 30, median: 0.03, routes: []string{"/q", "/suggest"}, memMB: 320},
	"payments": {rps: 6, median: 0.15, routes: []string{"/charge"}, memMB: 140},
}

type routeStats struct {
	requests map[string]float64 // status -> count
	bucket   []float64          // cumulative counts per bucket
	sum      float64
	count    float64
}

type instance struct {
	mu      sync.Mutex
	service string
	name    string
	port    int
	mode    string
	started time.Time
	routes  map[string]*routeStats
	cpu     float64
	memMB   float64
	queue   float64
	srv     *http.Server
	r       *rand.Rand
}

func newInstance(service string, idx, port int) *instance {
	in := &instance{service: service, name: fmt.Sprintf("%s-%d", service, idx), port: port, mode: "normal",
		r: rand.New(rand.NewSource(int64(port)))}
	in.reset()
	return in
}

// reset is what a process restart looks like from outside: counters start at 0.
func (in *instance) reset() {
	in.started = time.Now()
	in.routes = map[string]*routeStats{}
	for _, r := range specs[in.service].routes {
		in.routes[r] = &routeStats{requests: map[string]float64{}, bucket: make([]float64, len(buckets))}
	}
	in.memMB = specs[in.service].memMB
}

func (in *instance) tick(dt float64) {
	in.mu.Lock()
	defer in.mu.Unlock()
	if in.mode == "down" {
		return
	}
	sp := specs[in.service]
	// Traffic follows a slow wave so graphs are not flat lines.
	wave := 1 + 0.3*math.Sin(float64(time.Now().Unix())/90)
	expected := sp.rps * wave * dt
	count := int(expected)
	if in.r.Float64() < expected-float64(count) {
		count++
	}
	busy := 0.0
	for i := 0; i < count; i++ {
		route := sp.routes[in.r.Intn(len(sp.routes))]
		rs := in.routes[route]
		lat := sp.median * math.Exp(in.r.NormFloat64()*0.5)
		status := "200"
		switch in.mode {
		case "slow":
			lat *= 8
		case "errors":
			if in.r.Float64() < 0.25 {
				status = "500"
			}
		}
		if in.r.Float64() < 0.004 {
			status = "500" // a little background noise
		}
		if in.r.Float64() < 0.01 {
			status = "404"
		}
		rs.requests[status]++
		for b, le := range buckets {
			if lat <= le {
				rs.bucket[b]++
			}
		}
		rs.sum += lat
		rs.count++
		busy += lat
	}
	in.cpu = math.Min(1, 0.05+busy/dt/8+in.r.Float64()*0.03)
	in.queue = math.Max(0, busy/dt-1)
	if in.mode == "leak" {
		in.memMB += 4 * dt
	} else if in.memMB > sp.memMB {
		in.memMB = sp.memMB
	}
}

func (in *instance) metrics() string {
	in.mu.Lock()
	defer in.mu.Unlock()
	var b strings.Builder
	b.WriteString("# HELP http_requests_total Requests handled, by route and status.\n# TYPE http_requests_total counter\n")
	routes := make([]string, 0, len(in.routes))
	for r := range in.routes {
		routes = append(routes, r)
	}
	sort.Strings(routes)
	for _, r := range routes {
		st := in.routes[r]
		codes := make([]string, 0, len(st.requests))
		for c := range st.requests {
			codes = append(codes, c)
		}
		sort.Strings(codes)
		for _, c := range codes {
			fmt.Fprintf(&b, "http_requests_total{route=%q,status=%q} %g\n", r, c, st.requests[c])
		}
	}
	b.WriteString("# HELP http_request_duration_seconds Time to answer a request.\n# TYPE http_request_duration_seconds histogram\n")
	for _, r := range routes {
		st := in.routes[r]
		for i, le := range buckets {
			fmt.Fprintf(&b, "http_request_duration_seconds_bucket{route=%q,le=%q} %g\n", r, strconv.FormatFloat(le, 'g', -1, 64), st.bucket[i])
		}
		fmt.Fprintf(&b, "http_request_duration_seconds_bucket{route=%q,le=\"+Inf\"} %g\n", r, st.count)
		fmt.Fprintf(&b, "http_request_duration_seconds_sum{route=%q} %g\n", r, st.sum)
		fmt.Fprintf(&b, "http_request_duration_seconds_count{route=%q} %g\n", r, st.count)
	}
	fmt.Fprintf(&b, "# TYPE process_cpu_ratio gauge\nprocess_cpu_ratio %.4f\n", in.cpu)
	fmt.Fprintf(&b, "# TYPE process_memory_bytes gauge\nprocess_memory_bytes %.0f\n", in.memMB*1024*1024)
	fmt.Fprintf(&b, "# TYPE worker_queue_depth gauge\nworker_queue_depth %.2f\n", in.queue)
	fmt.Fprintf(&b, "# TYPE process_start_time_seconds gauge\nprocess_start_time_seconds %d\n", in.started.Unix())
	return b.String()
}

// start opens the instance's own port. stop closes it, like a crashed process.
func (in *instance) start() error {
	mux := http.NewServeMux()
	mux.HandleFunc("/metrics", func(w http.ResponseWriter, r *http.Request) {
		in.mu.Lock()
		slow := in.mode == "slow"
		in.mu.Unlock()
		if slow {
			time.Sleep(300 * time.Millisecond) // a busy process answers scrapes late too
		}
		w.Header().Set("Content-Type", "text/plain; version=0.0.4")
		w.Write([]byte(in.metrics()))
	})
	ln, err := net.Listen("tcp", fmt.Sprintf(":%d", in.port))
	if err != nil {
		return err
	}
	in.srv = &http.Server{Handler: mux, ReadHeaderTimeout: 5 * time.Second}
	go in.srv.Serve(ln)
	return nil
}

func (in *instance) setMode(mode string) error {
	in.mu.Lock()
	prev := in.mode
	in.mode = mode
	in.mu.Unlock()
	switch {
	case mode == "down" && prev != "down":
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		in.srv.Shutdown(ctx)
	case mode != "down" && prev == "down":
		in.mu.Lock()
		in.reset()
		in.mu.Unlock()
		return in.start()
	}
	return nil
}

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func main() {
	base, _ := strconv.Atoi(env("BASE_PORT", "9400"))
	host := env("ADVERTISE_HOST", "127.0.0.1")
	apiURL := env("API_URL", "http://127.0.0.1:8000")
	var all []*instance
	port := base
	for _, part := range strings.Split(env("FLEET", "checkout:2,search:2,payments:1"), ",") {
		sv, nStr, _ := strings.Cut(strings.TrimSpace(part), ":")
		if _, ok := specs[sv]; !ok {
			log.Fatalf("unknown service %q", sv)
		}
		n, _ := strconv.Atoi(nStr)
		for i := 1; i <= n; i++ {
			in := newInstance(sv, i, port)
			if err := in.start(); err != nil {
				log.Fatal(err)
			}
			all = append(all, in)
			port++
		}
	}
	byName := map[string]*instance{}
	for _, in := range all {
		byName[in.name] = in
	}

	go func() {
		last := time.Now()
		for range time.Tick(100 * time.Millisecond) {
			now := time.Now()
			dt := now.Sub(last).Seconds()
			last = now
			for _, in := range all {
				in.tick(dt)
			}
		}
	}()

	// Service discovery: tell the API where each instance can be scraped.
	// Registration keeps going while an instance is "down": the target still
	// exists, it just does not answer, which is exactly what "up == 0" is for.
	go func() {
		client := &http.Client{Timeout: 3 * time.Second}
		for {
			for _, in := range all {
				body, _ := json.Marshal(map[string]string{"job": in.service, "instance": in.name,
					"url": fmt.Sprintf("http://%s:%d/metrics", host, in.port)})
				resp, err := client.Post(apiURL+"/api/targets/register", "application/json", bytes.NewReader(body))
				if err == nil {
					resp.Body.Close()
				}
			}
			time.Sleep(15 * time.Second)
		}
	}()

	mux := http.NewServeMux()
	mux.HandleFunc("GET /instances", func(w http.ResponseWriter, r *http.Request) {
		type row struct {
			Name, Service, Mode string
			Port                int
		}
		var out []row
		for _, in := range all {
			in.mu.Lock()
			out = append(out, row{in.name, in.service, in.mode, in.port})
			in.mu.Unlock()
		}
		w.Header().Set("Content-Type", "application/json")
		json.NewEncoder(w).Encode(out)
	})
	mux.HandleFunc("POST /chaos", func(w http.ResponseWriter, r *http.Request) {
		var req struct{ Instance, Mode string }
		if json.NewDecoder(r.Body).Decode(&req) != nil {
			http.Error(w, "bad json", 400)
			return
		}
		in := byName[req.Instance]
		valid := map[string]bool{"normal": true, "slow": true, "errors": true, "down": true, "leak": true}
		if in == nil || !valid[req.Mode] {
			http.Error(w, "unknown instance or mode", 404)
			return
		}
		if err := in.setMode(req.Mode); err != nil {
			http.Error(w, err.Error(), 500)
			return
		}
		log.Printf("%s -> %s", in.name, req.Mode)
		w.WriteHeader(204)
	})
	mux.HandleFunc("GET /healthz", func(w http.ResponseWriter, r *http.Request) { w.Write([]byte("ok")) })
	addr := env("CONTROL", ":9399")
	log.Printf("fleet: %d instances from port %d, control on %s", len(all), base, addr)
	log.Fatal(http.ListenAndServe(addr, mux))
}
