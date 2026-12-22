// phiencho is one binary with three roles: engine, gateway and bots.
package main

import (
	"context"
	"log"
	"net/http"
	"os"
	"os/signal"
	"strconv"
	"strings"
	"syscall"
	"time"

	"github.com/khoachung89/systemdesignexploration/vol2/ch13/engine/internal/node"
)

func env(k, def string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return def
}

func envInt(k string, def int) int {
	if v, err := strconv.Atoi(os.Getenv(k)); err == nil {
		return v
	}
	return def
}

func serve(addr string, h http.Handler) {
	srv := &http.Server{Addr: addr, Handler: h, ReadHeaderTimeout: 5 * time.Second}
	go func() {
		if err := srv.ListenAndServe(); err != nil && err != http.ErrServerClosed {
			log.Fatal(err)
		}
	}()
	log.Printf("listening on %s", addr)
	sig := make(chan os.Signal, 1)
	signal.Notify(sig, syscall.SIGINT, syscall.SIGTERM)
	<-sig
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	_ = srv.Shutdown(ctx)
}

func main() {
	role := "engine"
	if len(os.Args) > 1 {
		role = os.Args[1]
	}
	port := env("PORT", map[string]string{"engine": "7000", "gateway": "8080", "bots": "7100"}[role])
	switch role {
	case "engine":
		host, _ := os.Hostname()
		r, leader := env("ROLE", "primary"), env("LEADER", "")
		// In Kubernetes the StatefulSet pod engine-0 starts as primary and
		// every other ordinal as its standby.
		if r == "auto" {
			if strings.HasSuffix(host, "-0") {
				r = "primary"
			} else {
				r = "standby"
			}
		}
		node.HoldIfDown(env("DATA_DIR", "./data"))
		n, err := node.New(node.Config{
			DataDir: env("DATA_DIR", "./data"), Role: r, Leader: leader, Name: env("NODE_NAME", host),
			Fsync: env("FSYNC", "1") == "1", ReplWait: time.Duration(envInt("REPL_WAIT_MS", 200)) * time.Millisecond,
			MaxBatch: envInt("MAX_BATCH", 512), EventKeep: envInt("EVENT_KEEP", 300000),
		})
		if err != nil {
			log.Fatal(err)
		}
		serve(":"+port, n.Handler())
	case "gateway":
		serve(":"+port, newGateway())
	case "bots":
		serve(":"+port, newBots())
	default:
		log.Fatalf("unknown role %q (engine, gateway or bots)", role)
	}
}
