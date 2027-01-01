import { prisma } from "@sentinel/database";
import { closeRedis } from "@sentinel/shared/redis";
import { closeHttpServer, handleShutdown } from "@sentinel/shared/shutdown";
import { buildApp } from "./app.js";
import { env } from "./env.js";
import { createCredentialCipher } from "./providers/credential-cipher.js";
import { createOpenAiAdapter } from "./providers/openai.js";
import { createProviderService } from "./providers/provider-service.js";

const { logLevel, providerTimeoutMs: timeoutMs, streamIdleTimeoutMs } = env;
const providers = createProviderService({
  db: prisma,
  // Stops the process if the variable is missing or invalid.
  cipher: createCredentialCipher(process.env.CREDENTIAL_ENCRYPTION_KEYS),
  adapters: { openai: createOpenAiAdapter({ timeoutMs, streamIdleTimeoutMs }) },
});
const app = buildApp({ db: prisma, providers, streamIdleTimeoutMs, logLevel });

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
