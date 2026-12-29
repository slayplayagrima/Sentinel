import { env } from "./env.js";
import { createHealthServer } from "./health.js";

// BullMQ job processors will start here in a later step.
const health = createHealthServer();

health.on("error", (error) => {
  console.error("Worker health server failed", error);
  process.exitCode = 1;
});

health.listen(env.port, env.host, () => {
  console.log(`Worker started, health check at http://${env.host}:${env.port}/health`);
});

function shutdown(signal: NodeJS.Signals): void {
  console.log(`Worker received ${signal}, shutting down`);
  health.close();
}

process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
