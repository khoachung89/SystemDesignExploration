import Fastify, { type FastifyReply, type FastifyRequest } from "fastify";
import client from "prom-client";
import type { Config } from "./config.js";
import type { Store, Post, DataSource } from "./store.js";
import { type Cache, type Sessions, type Queue, KEY_POST_LIST, postKey } from "./redis.js";

export const VERSION = "ch01-1.0.0";

interface Deps {
  config: Config;
  store: Store;
  cache: Cache;
  sessions: Sessions;
  queue: Queue;
}

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export function buildServer({ config, store, cache, sessions, queue }: Deps) {
  const app = Fastify({
    logger: { level: process.env.LOG_LEVEL ?? "info", base: { instance: config.instance } },
    disableRequestLogging: true,
  });
  const started = Date.now();

  // ---- Metrics (scraped by Prometheus, see monitoring/) --------------------
  const registry = new client.Registry();
  client.collectDefaultMetrics({ register: registry });
  const requests = new client.Counter({
    name: "api_http_requests_total",
    help: "HTTP requests handled by this API instance",
    labelNames: ["route", "code"],
    registers: [registry],
  });
  const duration = new client.Histogram({
    name: "api_http_request_duration_seconds",
    help: "Latency of HTTP requests",
    labelNames: ["route"],
    registers: [registry],
  });

  // ---- Cross-cutting hooks -------------------------------------------------
  app.addHook("onRequest", async (req, reply) => {
    // Every response names the replica that produced it, so you can watch
    // the load balancer spread the traffic.
    reply.header("X-Served-By", config.instance);
    // The UI is served from another origin (the "CDN"), so allow CORS.
    reply.header("Access-Control-Allow-Origin", config.corsOrigin);
    reply.header("Access-Control-Allow-Headers", "Content-Type, Authorization");
    reply.header("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    // Without this the browser hides our custom headers from JavaScript.
    reply.header("Access-Control-Expose-Headers", "X-Served-By, X-Cache, X-Data-Source");
    if (req.method === "OPTIONS") {
      reply.code(204).send();
    }
  });
  app.addHook("onResponse", async (req, reply) => {
    const route = req.routeOptions.url ?? "unknown";
    requests.inc({ route, code: String(reply.statusCode) });
    duration.observe({ route }, reply.elapsedTime / 1000);
    if (route !== "/healthz" && route !== "/metrics" && req.method !== "OPTIONS") {
      req.log.info({ method: req.method, url: req.url, code: reply.statusCode, ms: Math.round(reply.elapsedTime) }, "request");
    }
  });
  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof HttpError) {
      return reply.code(err.status).send({ error: err.message });
    }
    if (err.statusCode && err.statusCode < 500) {
      return reply.code(err.statusCode).send({ error: err.message });
    }
    req.log.error({ err }, "request failed");
    return reply.code(503).send({ error: "a backend dependency is unavailable" });
  });

  async function currentUser(req: FastifyRequest): Promise<string> {
    const auth = req.headers.authorization ?? "";
    const token = auth.startsWith("Bearer ") ? auth.slice(7) : undefined;
    const name = await sessions.lookup(token);
    if (!name) throw new HttpError(401, "not logged in");
    return name;
  }

  function sendData(reply: FastifyReply, body: unknown, hit: boolean, source: DataSource) {
    reply.header("X-Cache", hit ? "HIT" : "MISS");
    reply.header("X-Data-Source", hit ? "cache" : source);
    return body;
  }

  // ---- Routes ----------------------------------------------------------------

  // Liveness only. Dependencies are reported on /api/info, so a slow database
  // does not make the load balancer take every replica out of rotation.
  app.get("/healthz", async () => ({ status: "ok", instance: config.instance }));

  app.get("/metrics", async (_req, reply) => {
    reply.header("Content-Type", registry.contentType);
    return registry.metrics();
  });

  app.get("/api/info", async () => {
    const [database, cacheStats, queueStats] = await Promise.all([store.status(), cache.stats(), queue.stats()]);
    return {
      instance: config.instance,
      version: VERSION,
      uptime_seconds: Math.round((Date.now() - started) / 1000),
      database,
      cache: cacheStats,
      queue: queueStats,
    };
  });

  app.post<{ Body: { name?: unknown } }>("/api/sessions", async (req, reply) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (name.length < 1 || name.length > 40) throw new HttpError(400, "name must be 1-40 characters");
    const token = await sessions.create(name);
    reply.code(201);
    return { token, name };
  });

  app.get("/api/me", async (req) => ({ name: await currentUser(req) }));

  app.get("/api/posts", async (_req, reply) => {
    let source: DataSource = "primary";
    const { value, hit } = await cache.getOrLoad(KEY_POST_LIST, config.listCacheTtl, async () => {
      const [posts, src] = await store.listPosts(50);
      source = src;
      return posts;
    });
    return sendData(reply, value, hit, source);
  });

  app.get<{ Params: { id: string } }>("/api/posts/:id", async (req, reply) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "bad id");
    let source: DataSource = "primary";
    const { value, hit } = await cache.getOrLoad<Post | null>(postKey(id), config.itemCacheTtl, async () => {
      const [post, src] = await store.getPost(id);
      source = src;
      return post;
    });
    if (!value) throw new HttpError(404, "post not found");
    return sendData(reply, value, hit, source);
  });

  app.post<{ Body: { content?: unknown } }>("/api/posts", async (req, reply) => {
    const author = await currentUser(req);
    const content = typeof req.body?.content === "string" ? req.body.content.trim() : "";
    if (content.length < 1 || content.length > 1000) throw new HttpError(400, "content must be 1-1000 characters");

    // 1. Write to the primary. We answer with the primary's row, so the author
    //    sees the new post at once even if the replica is a little behind.
    const post = await store.createPost(author, content);
    // 2. The cached "latest posts" list is now stale.
    await cache.invalidate(KEY_POST_LIST);
    // 3. Hand the slow work to the workers instead of doing it in the request.
    try {
      await queue.publishPostCreated(post.id);
    } catch (err) {
      // The post is saved; it just stays "pending" until it is re-queued.
      req.log.warn({ err, postId: post.id }, "publish failed");
    }
    reply.code(201).header("X-Data-Source", "primary");
    return post;
  });

  return app;
}
