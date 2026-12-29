import { prisma } from "@sentinel/database";
import { closeRedis } from "@sentinel/shared/redis";
import { handleShutdown } from "@sentinel/shared/shutdown";
import { env } from "./env.js";
import { closeHealthServer, createHealthServer } from "./health.js";

const health = createHealthServer();

const shutdown = handleShutdown(
  [
    // BullMQ workers will close here first, so that no new job starts and
    // current jobs can still use the connections below.
    { name: "health server", close: () => closeHealthServer(health) },
    { name: "Redis", close: closeRedis },
    { name: "PostgreSQL", close: () => prisma.$disconnect() },
  ],
  {
    info: (message) => console.log(message),
    error: (error, message) => console.error(message, error),
  },
);

health.on("error", (error) => {
  console.error("Worker health server failed", error);
  void shutdown("health server failed", 1);
});

health.listen(env.port, env.host, () => {
  console.log(`Worker started, health check at http://${env.host}:${env.port}/health`);
});
