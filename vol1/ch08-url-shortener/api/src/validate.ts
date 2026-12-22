// Input checks for new links. Kept separate so they are easy to test.
export const MAX_URL = 2048;
export const ALIAS_RE = /^[A-Za-z0-9_-]{3,30}$/;
export const CODE_RE = /^[A-Za-z0-9_-]{2,30}$/;
// Paths the short domain itself uses; an alias must not shadow them.
const RESERVED = new Set(["api", "healthz", "metrics", "admin", "static", "favicon.ico", "robots.txt"]);

export function checkUrl(raw: unknown, shortHosts: string[]): string {
  if (typeof raw !== "string" || raw.trim() === "") throw new Error("Thiếu URL");
  const s = raw.trim();
  if (s.length > MAX_URL) throw new Error(`URL dài quá ${MAX_URL} ký tự`);
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    throw new Error("URL không hợp lệ");
  }
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("Chỉ nhận http hoặc https");
  // A short link that points at another short link can loop forever.
  if (shortHosts.includes(u.host.toLowerCase())) throw new Error("Không rút gọn link của chính dịch vụ này");
  return u.toString();
}

export function checkAlias(alias: unknown): string | null {
  if (alias === undefined || alias === null || alias === "") return null;
  if (typeof alias !== "string" || !ALIAS_RE.test(alias)) {
    throw new Error("Alias chỉ gồm chữ, số, '-', '_' và dài 3–30 ký tự");
  }
  if (RESERVED.has(alias.toLowerCase())) throw new Error(`'${alias}' là đường dẫn dành riêng`);
  return alias;
}
