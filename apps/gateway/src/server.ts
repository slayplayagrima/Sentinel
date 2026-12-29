import { buildApp } from "./app.js";
import { env } from "./env.js";

const app = buildApp(env.logLevel);

// close() stops new connections and lets requests in progress finish.
async function shutdown(signal: NodeJS.Signals): Promise<void> {
  app.log.info({ signal }, "Shutting down");
  try {
    await app.close();
  } catch (error) {
    app.log.error(error, "Shutdown failed");
    process.exitCode = 1;
  }
}

process.once("SIGINT", (signal) => void shutdown(signal));
process.once("SIGTERM", (signal) => void shutdown(signal));

try {
  await app.listen({ host: env.host, port: env.port });
} catch (error) {
  app.log.error(error, "Startup failed");
  process.exitCode = 1;
}
