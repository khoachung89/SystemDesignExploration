// Web Mercator helpers, the same maths the tile service uses.
export const TILE = 256;

export function project(lat: number, lng: number, z: number): [number, number] {
  const n = 2 ** z * TILE;
  const s = Math.sin((lat * Math.PI) / 180);
  return [((lng + 180) / 360) * n, (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * n];
}

export function unproject(x: number, y: number, z: number): [number, number] {
  const n = 2 ** z * TILE;
  const lng = (x / n) * 360 - 180;
  const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  return [lat, lng];
}

export function minutes(sec: number): string {
  if (sec < 60) return `${Math.round(sec)} giây`;
  const m = Math.round(sec / 60);
  return m < 60 ? `${m} phút` : `${Math.floor(m / 60)} giờ ${m % 60} phút`;
}

export function km(m: number): string {
  return m < 1000 ? `${Math.round(m)} m` : `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}
