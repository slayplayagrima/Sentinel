import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import type { FastifyInstance } from "fastify";
import { redactKeys } from "./auth/key-format.js";

export const REQUEST_ID_HEADER = "x-request-id";

/**
 * For Fastify's genReqId option. Keeps the caller's ID, so that both sides can find
 * the same request in their logs. The ID ends up in our log and in a header for the
 * provider, so anything long, unusual or secret is replaced by a new ID.
 */
export function requestId(request: Pick<IncomingMessage, "headers">): string {
  const id = request.headers[REQUEST_ID_HEADER];
  const usable = typeof id === "string" && /^[\w.:-]{1,128}$/.test(id) && redactKeys(id) === id;
  return usable ? id : randomUUID();
}

/** Adds the ID to every response. Call this before any hook that can refuse a request. */
export function returnRequestId(app: FastifyInstance): void {
  app.addHook("onRequest", (request, reply, done) => {
    reply.header(REQUEST_ID_HEADER, request.id);
    done();
  });
}
