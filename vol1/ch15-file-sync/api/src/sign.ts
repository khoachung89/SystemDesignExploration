import { createHmac, timingSafeEqual } from "node:crypto";

// Same rule as the block store (Go): HMAC-SHA256 of "METHOD\nhash\nexp".
export function blockSig(secret: string, method: string, hash: string, exp: number): string {
  return createHmac("sha256", secret).update(`${method}\n${hash}\n${exp}`).digest("hex");
}

// Demo sign-in: a token is "user.expiry.hmac". Real systems use OIDC or
// sessions; what matters here is that every API call knows the owner.
export function makeToken(secret: string, user: string, ttlS = 7 * 24 * 3600): string {
  const exp = Math.floor(Date.now() / 1000) + ttlS;
  const mac = createHmac("sha256", secret).update(`user\n${user}\n${exp}`).digest("hex");
  return `${user}.${exp}.${mac}`;
}

export function readToken(secret: string, token: string): string | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [user, expS, mac] = parts;
  const exp = Number(expS);
  if (!Number.isFinite(exp) || exp < Date.now() / 1000) return null;
  const want = createHmac("sha256", secret).update(`user\n${user}\n${exp}`).digest("hex");
  if (want.length !== mac.length || !timingSafeEqual(Buffer.from(want), Buffer.from(mac))) return null;
  return user;
}
