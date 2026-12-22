export type Pt = { lat: number; lng: number; label?: string };
export type Step = { name: string; distance_m: number; duration_s: number };
export type Route = {
  points: [number, number][];
  limits: number[];
  distance_m: number;
  duration_s: number;
  freeflow_s: number;
  steps: Step[];
  edges: string[];
  tiles_used: number;
  nodes_expanded: number;
  live_segments: number;
  compute_ms: number;
  router?: string;
};
export type Hit = { name: string; kind: string; lat: number; lng: number };
export type Jam = { id: string; lat: number; lng: number; radius_m: number; until: number };

async function json<T>(r: Response): Promise<T> {
  if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error ?? `HTTP ${r.status}`);
  return r.json() as Promise<T>;
}

export async function route(a: Pt, b: Pt, traffic: boolean): Promise<Route> {
  const r = await fetch(`/v1/route?from=${a.lat},${a.lng}&to=${b.lat},${b.lng}&traffic=${traffic ? 1 : 0}`);
  const body = await json<Route>(r);
  body.router = r.headers.get("X-Router") ?? undefined;
  return body;
}

export async function eta(edges: string[]): Promise<number> {
  const r = await fetch("/v1/eta", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ edges }) });
  return (await json<{ duration_s: number }>(r)).duration_s;
}

export const search = (q: string) => fetch(`/api/search?q=${encodeURIComponent(q)}`).then((r) => json<Hit[]>(r));
export const jams = () => fetch("/api/incidents").then((r) => json<Jam[]>(r));
export const addJam = (lat: number, lng: number, radius_m: number) =>
  fetch("/api/incidents", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ lat, lng, radius_m, minutes: 20 }) }).then((r) => json<Jam>(r));
export const clearJam = (id: string) => fetch(`/api/incidents/${id}`, { method: "DELETE" });
export const traffic = () => fetch("/api/traffic").then((r) => json<Record<string, number>>(r));
export const manifest = () => fetch("/v1/manifest").then((r) => json<{ bbox: [number, number, number, number]; tiles: number; nodes: number; edges: number }>(r));
