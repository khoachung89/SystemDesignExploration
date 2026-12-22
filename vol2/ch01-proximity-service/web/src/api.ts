export type Place = {
  id: number;
  name: string;
  category: string;
  lat: number;
  lng: number;
  rating: number;
  distance_m?: number;
};
export type BBox = { lat_lo: number; lat_hi: number; lng_lo: number; lng_hi: number };
export type Algo = "geohash" | "quadtree" | "sql";
export type SearchInfo = {
  algo: string;
  micros?: number;
  ms?: number;
  candidates?: number;
  precision?: number | null;
  cells?: BBox[] | string[];
  quad_boxes_visited?: number;
  quad_age_s?: number;
  rows_in_lat_band?: number;
};
export type Search = { results: Place[]; info: SearchInfo; replica?: string; took_ms: number };

async function json<T>(r: Response): Promise<T> {
  if (!r.ok) throw new Error(`${r.status} ${await r.text()}`);
  return r.json() as Promise<T>;
}

export async function search(lat: number, lng: number, radius: number, algo: Algo, category: string): Promise<Search> {
  const q = new URLSearchParams({ lat: String(lat), lng: String(lng), radius: String(radius), limit: "30" });
  if (category) q.set("category", category);
  const t0 = performance.now();
  let r: Response;
  if (algo === "sql") {
    r = await fetch(`/api/places/sql-nearby?${q}`);
  } else {
    q.set("algo", algo);
    r = await fetch(`/v1/nearby?${q}`);
  }
  const body = await json<{ results: Place[]; info: SearchInfo }>(r);
  return { ...body, replica: r.headers.get("x-upstream") ?? undefined, took_ms: performance.now() - t0 };
}

export type DensityCell = BBox & { hash: string; count: number };
export const density = (b: BBox, precision: number) =>
  fetch(`/v1/density?${new URLSearchParams({ ...strs(b), precision: String(precision) })}`).then((r) =>
    json<{ cells: DensityCell[] }>(r),
  );

export type Leaf = { box: BBox; count: number };
export const quadLeaves = (b: BBox) =>
  fetch(`/v1/quadtree?${new URLSearchParams(strs(b))}`).then((r) => json<{ leaves: Leaf[] }>(r));

export const stats = () => fetch("/v1/stats").then((r) => json<Record<string, unknown>>(r));
export const categories = () => fetch("/api/categories").then((r) => json<Record<string, string>>(r));
export const detail = (id: number) => fetch(`/api/places/${id}`).then((r) => json<Place & { cache: string }>(r));

export const createPlace = (p: Omit<Place, "id">) =>
  fetch("/api/places", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(p) }).then(
    (r) => json<Place>(r),
  );
export const movePlace = (id: number, lat: number, lng: number) =>
  fetch(`/api/places/${id}`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ lat, lng }),
  }).then((r) => json<Place>(r));
export const deletePlace = async (id: number) => {
  const r = await fetch(`/api/places/${id}`, { method: "DELETE" });
  if (!r.ok && r.status !== 404) throw new Error(String(r.status));
};

function strs(b: BBox): Record<string, string> {
  return { lat_lo: String(b.lat_lo), lat_hi: String(b.lat_hi), lng_lo: String(b.lng_lo), lng_hi: String(b.lng_hi) };
}
