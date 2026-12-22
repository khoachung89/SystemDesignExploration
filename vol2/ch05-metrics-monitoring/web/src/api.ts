export type Row = { metric: Record<string, string>; values: [number, number][] };

export async function queryRange(query: string, minutes: number, step: number): Promise<{ rows: Row[]; took: number }> {
  const end = Date.now() / 1000;
  const start = end - minutes * 60;
  const u = `/tsdb/api/query_range?${new URLSearchParams({ query, start: String(start), end: String(end), step: `${step}s` })}`;
  const r = await fetch(u);
  const body = await r.json();
  if (!r.ok) throw new Error(body.error ?? r.statusText);
  return { rows: body.result, took: body.took_ms };
}

export async function getJSON<T>(u: string): Promise<T> {
  const r = await fetch(u);
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json();
}

export async function send(method: string, u: string, body?: unknown): Promise<string | null> {
  const r = await fetch(u, { method, headers: { "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  if (r.ok) return null;
  try {
    const j = await r.json();
    return typeof j.detail === "string" ? j.detail : JSON.stringify(j.detail ?? j);
  } catch {
    return r.statusText;
  }
}
