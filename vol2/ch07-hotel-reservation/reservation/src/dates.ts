// Dates are plain "YYYY-MM-DD" strings in UTC. A stay from 2027-01-10 to
// 2027-01-12 uses the nights of the 10th and the 11th.
const DAY = 86_400_000;

export function isDate(s: unknown): s is string {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + "T00:00:00Z");
  // Round-trip so that 2027-02-30 is refused instead of becoming March 2nd.
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === s;
}

export function today(): string {
  return new Date().toISOString().slice(0, 10);
}

export function addDays(d: string, n: number): string {
  return new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
}

export function nightsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = from; d < to; d = addDays(d, 1)) out.push(d);
  return out;
}
