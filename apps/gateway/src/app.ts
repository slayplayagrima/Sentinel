import type { PrismaClient } from "@sentinel/database";
import Fastify, { type FastifyInstance, type FastifyRequest } from "fastify";
import { requireApiKey } from "./auth/authenticate.js";
import { redactKeys } from "./auth/key-format.js";
import { registerErrorHandlers } from "./errors.js";
import { answerInvalidUrl, MAX_SEGMENT_LENGTH, refuseLongSegments } from "./invalid-url.js";
import type { ProviderService } from "./providers/provider-service.js";
import { requestId, returnRequestId } from "./request-id.js";
import { registerChatCompletionsRoute } from "./routes/chat-completions.js";
import { registerMeRoute } from "./routes/me.js";

export interface AppOptions {
  db: PrismaClient;
  providers: ProviderService;
  /** How long a client may take no data from a stream before it is disconnected. */
  streamIdleTimeoutMs: number;
  logLevel: string;
  /** Where the log goes. The default is standard output. */
  logStream?: { write: (line: string) => void };
}

/**
 * Builds the server without opening a port, so tests can call routes directly
 * with app.inject() instead of using the network.
 */
export function buildApp(options: AppOptions): FastifyInstance {
  const { db, providers, streamIdleTimeoutMs, logLevel, logStream } = options;
  const app = Fastify({
    genReqId: requestId,
    frameworkErrors: answerInvalidUrl,
    routerOptions: { maxParamLength: MAX_SEGMENT_LENGTH },
    logger: {
      level: logLevel,
      stream: logStream,
      // For broken HTTP, Node.js adds the raw request to the error, API key included.
      redact: { paths: ["err.rawPacket"], remove: true },
      serializers: {
        // Leaves out the headers, which contain the API key.
        req: (request: FastifyRequest) => ({
          method: request.method,
          url: redactKeys(request.url),
          remoteAddress: request.ip,
        }),
      },
    },
  });

  registerErrorHandlers(app);
  returnRequestId(app);
  refuseLongSegments(app);
  requireApiKey(app, db);

  app.get("/health", { config: { public: true } }, () => ({ status: "ok", service: "gateway" }));
  registerMeRoute(app, db);
  registerChatCompletionsRoute(app, providers, streamIdleTimeoutMs);

  return app;
}
