// Sends a traffic pattern to one route and records what happened to each request.

export const ALGORITHMS = [
  { key: "fixed", route: "/api/fixed/demo", title: "Cửa sổ cố định", short: "Fixed window" },
  { key: "sliding-log", route: "/api/sliding-log/demo", title: "Nhật ký trượt", short: "Sliding log" },
  { key: "sliding-counter", route: "/api/sliding-counter/demo", title: "Bộ đếm trượt", short: "Sliding counter" },
  { key: "token-bucket", route: "/api/token-bucket/demo", title: "Xô token", short: "Token bucket" },
  { key: "leaky-bucket", route: "/api/leaky-bucket/demo", title: "Xô rò rỉ", short: "Leaky bucket" },
] as const;

export type Outcome = "allowed" | "delayed" | "denied" | "error";

export interface Shot {
  sentAt: number; // ms since the run started
  doneAt: number;
  status: number;
  outcome: Outcome;
  delayMs: number;
  remaining: string;
  retryAfter: string;
  instance: string;
}

export interface Pattern {
  key: string;
  title: string;
  hint: string;
  /** Send times in ms from the start of the run. */
  schedule: (windowMs: number) => number[];
  durationMs: number;
}

export const PATTERNS: Pattern[] = [
  {
    key: "burst",
    title: "Dồn dập 12 request",
    hint: "12 request gửi gần như cùng lúc",
    schedule: () => Array.from({ length: 12 }, (_, i) => i * 5),
    durationMs: 6000,
  },
  {
    key: "steady",
    title: "Đều 2 req/s trong 6 giây",
    hint: "Gấp đôi mức cho phép trung bình (1 req/s)",
    schedule: () => Array.from({ length: 12 }, (_, i) => i * 500),
    durationMs: 7000,
  },
  {
    key: "edge",
    title: "Sát mép cửa sổ",
    hint: "5 request ngay trước khi cửa sổ 5 giây đổi, 5 request ngay sau",
    // Windows are aligned to the clock (now % window), so aim at the next boundary.
    schedule: (windowMs) => {
      const now = Date.now();
      let toBoundary = windowMs - (now % windowMs);
      if (toBoundary < 600) toBoundary += windowMs;
      const before = toBoundary - 250;
      const after = toBoundary + 50;
      return [...Array.from({ length: 5 }, (_, i) => before + i * 20), ...Array.from({ length: 5 }, (_, i) => after + i * 20)];
    },
    durationMs: 6000,
  },
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function resetCounters(): Promise<void> {
  await fetch("/admin/reset", { method: "POST" });
}

export async function runPattern(
  route: string,
  apiKey: string,
  schedule: number[],
  onShot: (s: Shot) => void,
): Promise<void> {
  const start = performance.now();
  const headers: HeadersInit = apiKey ? { "x-api-key": apiKey } : {};
  const inflight = schedule.map(async (at) => {
    await sleep(Math.max(0, at - (performance.now() - start)));
    const sentAt = performance.now() - start;
    try {
      const r = await fetch(route, { headers, cache: "no-store" });
      const delayMs = Number(r.headers.get("x-ratelimit-delay-ms") ?? 0);
      onShot({
        sentAt,
        doneAt: performance.now() - start,
        status: r.status,
        outcome: r.status === 429 ? "denied" : !r.ok ? "error" : delayMs > 0 ? "delayed" : "allowed",
        delayMs,
        remaining: r.headers.get("ratelimit-remaining") ?? "",
        retryAfter: r.headers.get("retry-after") ?? "",
        instance: r.headers.get("x-gateway-instance") ?? "",
      });
    } catch {
      onShot({ sentAt, doneAt: performance.now() - start, status: 0, outcome: "error", delayMs: 0, remaining: "", retryAfter: "", instance: "" });
    }
  });
  await Promise.all(inflight);
}
