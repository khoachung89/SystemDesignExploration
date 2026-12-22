// Demo session tokens "uid.exp.sig", signed by the API with a shared secret.
import { createHmac, timingSafeEqual } from "node:crypto";

export function readToken(token: string, secret: string, now = Date.now()): number | null {
  const parts = token.split(".");
  if (parts.length !== 3) return null;
  const [uid, exp, sig] = parts;
  const want = createHmac("sha256", secret).update(`${uid}.${exp}`).digest("hex");
  if (sig.length !== want.length || !timingSafeEqual(Buffer.from(sig), Buffer.from(want))) return null;
  if (Number(exp) * 1000 < now) return null;
  const id = Number(uid);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function makeToken(uid: number, secret: string, ttlS = 86_400, now = Date.now()): string {
  const exp = Math.floor(now / 1000) + ttlS;
  return `${uid}.${exp}.${createHmac("sha256", secret).update(`${uid}.${exp}`).digest("hex")}`;
}
