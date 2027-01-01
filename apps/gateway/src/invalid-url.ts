import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { errorBody, HttpError } from "./errors.js";
import { REQUEST_ID_HEADER } from "./request-id.js";

const MESSAGE = "Invalid URL";

/** Longer than any ID. It is also the router's own limit for a parameter like :id. */
export const MAX_SEGMENT_LENGTH = 100;

/**
 * For Fastify's frameworkErrors option. The router refuses some URLs before any
 * hook or error handler runs, and its own answer would repeat the URL.
 */
export function answerInvalidUrl(
  _error: FastifyError,
  request: FastifyRequest,
  reply: FastifyReply,
): void {
  // The hook that adds the ID to every other response does not run here.
  void reply.header(REQUEST_ID_HEADER, request.id).code(400).send(errorBody(400, MESSAGE));
}

/**
 * The router checks the length only where a route has a parameter, so its answer
 * would show which routes exist. This gives the same answer for every path.
 *
 * Call this before requireApiKey(), because hooks run in the order they are added.
 */
export function refuseLongSegments(app: FastifyInstance): void {
  app.addHook("onRequest", (request, _reply, done) => {
    const path = request.url.split(/[?#]/, 1)[0]!;
    const tooLong = path.split("/").some((segment) => segment.length > MAX_SEGMENT_LENGTH);
    done(tooLong ? new HttpError(400, MESSAGE) : undefined);
  });
}
