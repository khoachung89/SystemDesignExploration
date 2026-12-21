// Entry point of the stateless API tier.
//
// Every replica is identical and keeps nothing in its own memory: sessions are
// in Redis, data is in PostgreSQL. So the load balancer may send any request
// to any replica, and replicas can be added or removed at any time.
import { config } from "./config.js";
import { Store } from "./store.js";
import { Cache, Sessions, Queue } from "./redis.js";
import { buildServer } from "./server.js";

const store = new Store(config.primaryUrl, config.replicaUrl);
const cache = new Cache(config.cacheUrl);
const sessions = new Sessions(config.sessionUrl, config.sessionTtl);
const queue = new Queue(config.queueUrl);
const app = buildServer({ config, store, cache, sessions, queue });

await app.listen({ host: "0.0.0.0", port: config.port });

// Graceful shutdown: stop accepting new requests, finish the ones in flight.
// This is what makes rolling updates and scaling down safe.
for (const signal of ["SIGTERM", "SIGINT"] as const) {
  process.once(signal, async () => {
    app.log.info({ signal }, "shutting down");
    await app.close();
    await store.close();
    process.exit(0);
  });
}
