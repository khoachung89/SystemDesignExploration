// autocomplete runs in one of two roles:
//
//	autocomplete shard    holds one slice of the query trie in memory
//	autocomplete gateway  routes /api/suggest to the right shard, with a cache
package main

import (
	"log"
	"os"
	"strconv"
	"strings"
	"time"
)

func env(k, d string) string {
	if v := os.Getenv(k); v != "" {
		return v
	}
	return d
}

func envInt(k string, d int) int {
	if v, err := strconv.Atoi(os.Getenv(k)); err == nil {
		return v
	}
	return d
}

func main() {
	if len(os.Args) < 2 {
		log.Fatal("usage: autocomplete shard|gateway")
	}
	listen := env("LISTEN", ":8080")
	snap := env("SNAPSHOT_URL", "http://collector:8000")
	switch os.Args[1] {
	case "shard":
		index := envInt("SHARD_INDEX", -1)
		if index < 0 {
			// in Kubernetes the pod is suggest-0, suggest-1, ...: take the number from the name
			name := env("POD_NAME", env("HOSTNAME", ""))
			if i := strings.LastIndex(name, "-"); i >= 0 {
				index, _ = strconv.Atoi(name[i+1:])
			}
			if index < 0 {
				index = 0
			}
		}
		runShard(listen, snap, index, envInt("TOP_K", 10), time.Duration(envInt("POLL_SECONDS", 3))*time.Second)
	case "gateway":
		shards := strings.Split(env("SHARDS", "http://suggest-0:8080,http://suggest-1:8080"), ",")
		runGateway(listen, snap, shards, time.Duration(envInt("CACHE_TTL_SECONDS", 10))*time.Second, envInt("CACHE_SIZE", 20000))
	default:
		log.Fatalf("unknown role %q", os.Args[1])
	}
}
