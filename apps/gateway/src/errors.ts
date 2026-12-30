import { STATUS_CODES } from "node:http";
import type { FastifyInstance } from "fastify";

/** An error whose message is safe to show to the caller. */
export class HttpError extends Error {
  constructor(
    readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

/** Also for a resource of another workspace, so that nobody learns that it exists. */
export const notFound = () => new HttpError(404, "Not found");

export const errorBody = (statusCode: number, message: string) => ({
  statusCode,
  error: STATUS_CODES[statusCode] ?? "Error",
  message,
});

/**
 * Every error response has the same three fields. By default, Fastify would send
 * the message of any error, which can contain details of a database query.
 */
export function registerErrorHandlers(app: FastifyInstance): void {
  app.setErrorHandler((error: Error & { statusCode?: number }, request, reply) => {
    const statusCode = error.statusCode ?? 500;
    if (statusCode >= 400 && statusCode < 500) {
      return reply.code(statusCode).send(errorBody(statusCode, error.message));
    }
    request.log.error(error, "Request failed");
    return reply.code(500).send(errorBody(500, "Something went wrong"));
  });

  // Fastify's own handler repeats the URL in the response and in the log.
  app.setNotFoundHandler((_request, reply) => reply.code(404).send(errorBody(404, "Not found")));
}
