// A tiny map projection with no tiles: longitude across, latitude up,
// squeezed by cos(latitude) so a metre is about the same both ways near the centre.
import type { BBox } from "./api";

export type View = { lat: number; lng: number; zoom: number }; // zoom = pixels per degree of latitude

export function toPx(v: View, w: number, h: number, lat: number, lng: number): [number, number] {
  const k = Math.cos((v.lat * Math.PI) / 180);
  return [w / 2 + (lng - v.lng) * v.zoom * k, h / 2 - (lat - v.lat) * v.zoom];
}

export function toLatLng(v: View, w: number, h: number, x: number, y: number): [number, number] {
  const k = Math.cos((v.lat * Math.PI) / 180);
  return [v.lat - (y - h / 2) / v.zoom, v.lng + (x - w / 2) / (v.zoom * k)];
}

export function viewBox(v: View, w: number, h: number): BBox {
  const [lat_hi, lng_lo] = toLatLng(v, w, h, 0, 0);
  const [lat_lo, lng_hi] = toLatLng(v, w, h, w, h);
  return { lat_lo, lat_hi, lng_lo, lng_hi };
}

/** Metres to pixels at the view's latitude. */
export const mToPx = (v: View, m: number) => (m / 111_320) * v.zoom;

/** A geohash precision whose cells are a few dozen pixels wide on screen. */
export function precisionForZoom(zoom: number): number {
  // cell height in degrees per precision (5 bits per char, alternating lng/lat)
  const heights = [0, 45, 5.625, 1.40625, 0.17578125, 0.0439453125, 0.0054931640625, 0.001373291015625];
  for (let p = 3; p <= 7; p++) if (heights[p] * zoom < 60) return Math.max(3, p - 1);
  return 7;
}

export const CATEGORY_COLORS: Record<string, string> = {
  "an-uong": "#d9603b",
  "ca-phe": "#8a5a2b",
  "khach-san": "#3d6fb6",
  "cay-xang": "#c9a227",
  "sieu-thi": "#2f8f6b",
  "tiem-thuoc": "#b0417a",
};
