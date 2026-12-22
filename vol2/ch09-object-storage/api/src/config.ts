const num = (k: string, d: number) => Number(process.env[k] ?? d);

export const config = {
  port: num("PORT", 8080),
  databaseUrl: process.env.DATABASE_URL ?? "postgresql://postgres@127.0.0.1:5432/hamchua",
  // "dn1=http://dn1:9000,dn2=http://dn2:9000,..."
  nodes: (process.env.DATANODES ?? "dn1=http://127.0.0.1:9001")
    .split(",").map((s) => s.trim()).filter(Boolean)
    .map((s) => { const [id, url] = s.split("="); return { id, url }; }),
  chunkSize: num("CHUNK_SIZE", 4 * 1024 * 1024),
  accessKey: process.env.ACCESS_KEY ?? "hamchua-demo",
  presignSecret: process.env.PRESIGN_SECRET ?? "doi-khi-chay-that",
  healthEveryMs: num("HEALTH_EVERY_MS", 2000),
  scrubEveryMs: num("SCRUB_EVERY_MS", 60000),
  gcEveryMs: num("GC_EVERY_MS", 5000),
  orphanMinAgeMs: num("ORPHAN_MIN_AGE_MS", 10 * 60 * 1000),
  maxObject: num("MAX_OBJECT_BYTES", 5 * 1024 * 1024 * 1024),
};

export type Durability = "replica3" | "ec4+2";
export const SCHEMES: Record<Durability, { copies: number; k: number; m: number }> = {
  replica3: { copies: 3, k: 1, m: 0 },
  "ec4+2": { copies: 6, k: 4, m: 2 },
};
