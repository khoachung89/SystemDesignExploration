// A presigned link lets someone without the access key read one object until
// a set time. The server keeps no list of links: the signature proves we made
// it, and the expiry is part of what was signed so it can't be stretched.
import { createHmac, timingSafeEqual } from "node:crypto";
import { config } from "./config.js";

const sign = (bucket: string, key: string, exp: number) =>
  createHmac("sha256", config.presignSecret).update(`GET\n${bucket}\n${key}\n${exp}`).digest("hex");

export function presign(bucket: string, key: string, expiresIn: number) {
  const exp = Math.floor(Date.now() / 1000) + Math.min(Math.max(expiresIn, 1), 7 * 24 * 3600);
  const path = `/p/${encodeURIComponent(bucket)}/${key.split("/").map(encodeURIComponent).join("/")}`;
  return { url: `${path}?exp=${exp}&sig=${sign(bucket, key, exp)}`, expires_at: new Date(exp * 1000).toISOString() };
}

export function checkPresign(bucket: string, key: string, exp: string, sig: string): "ok" | "expired" | "bad" {
  const e = Number(exp);
  if (!Number.isInteger(e) || typeof sig !== "string") return "bad";
  const want = Buffer.from(sign(bucket, key, e));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !timingSafeEqual(want, got)) return "bad";
  return e * 1000 < Date.now() ? "expired" : "ok";
}
