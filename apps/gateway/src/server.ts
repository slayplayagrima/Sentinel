import { prisma } from "@sentinel/database";
import { closeRedis } from "@sentinel/shared/redis";
import { closeHttpServer, handleShutdown } from "@sentinel/shared/shutdown";
import { buildApp } from "./app.js";
import { env } from "./env.js";

const app = buildApp({ db: prisma, logLevel: env.logLevel });

const shutdown = handleShutdown(
  [
    // First, because requests in progress may still need the connections below.
    // close() refuses new requests and waits for the current ones.
    { name: "HTTP server", close: () => closeHttpServer(app.server, () => app.close()) },
    { name: "Redis", close: closeRedis },
    { name: "PostgreSQL", close: () => prisma.$disconnect() },
  ],
  app.log,
);

try {
  await app.listen({ host: env.host, port: env.port });
} catch (error) {
  app.log.error(error, "Startup failed");
  await shutdown("startup failed", 1);
}
