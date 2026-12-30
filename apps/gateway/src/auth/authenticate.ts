import type { PrismaClient } from "@sentinel/database";
import type { FastifyInstance } from "fastify";
import { HttpError } from "../errors.js";
import { recordKeyUse, verifyApiKey } from "./api-keys.js";

/** Who is calling. It comes from the verified API key and never from request data. */
export interface AuthContext {
  readonly workspaceId: string;
  readonly apiKeyId: string;
}

declare module "fastify" {
  interface FastifyRequest {
    /** Throws on a public route, where nobody is authenticated. */
    readonly auth: AuthContext;
  }
  interface FastifyContextConfig {
    /** Opens the route to everyone. Every other route needs an API key. */
    public?: true;
  }
}

/**
 * Protects every route of the application, including unknown URLs and routes that
 * are added later. A route is open only if it says so: { config: { public: true } }.
 *
 * Call this with the root instance and not through app.register(), which would
 * limit the hook to the routes of that one plugin.
 */
export function requireApiKey(app: FastifyInstance, db: PrismaClient): void {
  // Only for a request without a context. The hook below hides it with the real value.
  app.decorateRequest("auth", {
    getter(): AuthContext {
      throw new Error("request.auth was used on a public route");
    },
  });

  // onRequest is the first step, before the body is read.
  app.addHook("onRequest", async (request, reply) => {
    if (request.routeOptions.config?.public === true) return;

    const key = /^Bearer +(\S+)$/i.exec(request.headers.authorization ?? "")?.[1];
    const result = key ? await verifyApiKey(db, key) : { ok: false as const, reason: "missing" };
    if (!result.ok) {
      request.log.info({ ...result, ok: undefined }, "Authentication failed");
      // The same answer in every case, so that a caller cannot test which keys exist.
      reply.header("www-authenticate", "Bearer");
      throw new HttpError(401, "Missing or invalid API key");
    }

    const { apiKey } = result;
    // Frozen, so that nobody can change the workspace inside the context. Not writable
    // and not configurable, so that nobody can replace the context itself.
    Object.defineProperty(request, "auth", {
      value: Object.freeze({ workspaceId: apiKey.workspaceId, apiKeyId: apiKey.id }),
      writable: false,
      configurable: false,
      enumerable: true,
    });

    try {
      await recordKeyUse(db, apiKey);
    } catch (error) {
      // The key is valid, so a failed timestamp is no reason to refuse the request.
      request.log.warn(error, "Could not update the last use of an API key");
    }
  });
}
