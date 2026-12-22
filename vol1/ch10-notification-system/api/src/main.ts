// One image, two roles: ROLE=api (default) or ROLE=worker.
import { startApi } from "./api.js";
import { startWorker } from "./worker.js";

const role = process.env.ROLE ?? "api";
(role === "worker" ? startWorker() : startApi()).catch((e) => {
  console.error(e);
  process.exit(1);
});
