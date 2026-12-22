import { config } from "./config.js";
import { migrate, pool } from "./db.js";

// One image, two roles: ROLE=api serves HTTP, ROLE=gc runs the collector.
async function main() {
  for (let i = 1; ; i++) {
    try {
      await migrate();
      break;
    } catch (e) {
      if (i >= 30) throw e;
      console.log(`waiting for database (${(e as Error).message})`);
      await new Promise((r) => setTimeout(r, 2000));
    }
  }
  if (config.role === "gc") {
    const { runLoop } = await import("./gc.js");
    console.log(`gc every ${config.gcEveryS}s, grace ${config.gcGraceS}s`);
    await runLoop();
  }
  const { buildApi } = await import("./api.js");
  const app = buildApi();
  const stop = async () => {
    await app.close();
    await pool.end();
    process.exit(0);
  };
  process.on("SIGTERM", stop);
  process.on("SIGINT", stop);
  await app.listen({ host: "0.0.0.0", port: config.port });
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
