import Fastify, { type FastifyInstance } from "fastify";

/**
 * Builds the server without opening a port, so tests can call routes directly
 * with app.inject() instead of using the network.
 */
export function buildApp(logLevel: string): FastifyInstance {
  const app = Fastify({ logger: { level: logLevel } });

  app.get("/health", () => ({ status: "ok", service: "gateway" }));

  return app;
}
