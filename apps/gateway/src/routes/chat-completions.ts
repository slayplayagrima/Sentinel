import { Readable } from "node:stream";
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { HttpError } from "../errors.js";
import type { ProviderService } from "../providers/provider-service.js";
import { ProviderError } from "../providers/provider-error.js";
import { InvalidRequest, readChatRequest } from "./chat-request.js";

/** Fastify's default of 1 MiB is too small for images, which are part of the JSON. */
const BODY_LIMIT_BYTES = 10 * 1024 * 1024;

/** POST /v1/chat/completions accepts and returns the same as OpenAI's endpoint. */
export function registerChatCompletionsRoute(
  app: FastifyInstance,
  providers: ProviderService,
  streamIdleTimeoutMs: number,
): void {
  const options = { bodyLimit: BODY_LIMIT_BYTES, errorHandler: sendError };

  app.post("/v1/chat/completions", options, async (request, reply) => {
    const { workspaceId } = request.auth;
    const body = readChatRequest(request.body);
    const call = trackCall(request, reply);

    const outgoing = { body, requestId: request.id, signal: call.signal };
    const result = await providers.chat(workspaceId, outgoing).catch((error: unknown) => {
      call.describe(describeFailure(error));
      throw error;
    });
    // The provider accepted the model, so it is a real name and safe to log.
    const { provider, providerRequestId } = result;
    call.describe({ provider, providerRequestId, model: body.model, stream: result.stream });

    if (!result.stream) return reply.type("application/json").send(result.json);

    const events = relay(result.events, reply, streamIdleTimeoutMs, call.describe);
    return (
      reply
        .header("content-type", "text/event-stream; charset=utf-8")
        .header("cache-control", "no-cache")
        // Waits for the client when its buffer is full, and ends the relay when it leaves.
        .send(Readable.from(events, { objectMode: false }))
    );
  });
}

/**
 * Gives a signal that is aborted when the connection to the client is gone, and logs
 * one line at the end. It has no prompt, no answer and no header.
 */
function trackCall(request: FastifyRequest, reply: FastifyReply) {
  const startedAt = performance.now();
  const client = new AbortController();
  const fields: Record<string, unknown> = { ...request.auth };

  const onClose = () => {
    client.abort();
    // Every byte was handed over, or the client left or was cut off before that.
    if (!reply.raw.writableFinished) fields.failure = "client_disconnected";
    const durationMs = Math.round(performance.now() - startedAt);
    request.log.info({ ...fields, durationMs }, "Chat completion ended");
  };
  // The client may already be gone, and then the event does not come again.
  if (reply.raw.destroyed) onClose();
  else reply.raw.once("close", onClose);

  return {
    signal: client.signal,
    describe: (more: Record<string, unknown>) => void Object.assign(fields, more),
  };
}

/** Passes the events on. After the first byte, an error can only be sent as an event. */
async function* relay(
  events: AsyncIterable<Buffer>,
  reply: FastifyReply,
  idleTimeoutMs: number,
  describe: (fields: Record<string, unknown>) => void,
): AsyncGenerator<Buffer> {
  try {
    for await (const event of events) {
      // Continues as soon as the client has room for more. A client that stays
      // connected and never reads would otherwise hold both connections forever.
      const stalled = setTimeout(() => reply.raw.destroy(), idleTimeoutMs);
      try {
        yield event;
      } finally {
        clearTimeout(stalled);
      }
    }
  } catch (error) {
    if (reply.raw.destroyed) return;
    describe(describeFailure(error));
    if (!(error instanceof ProviderError)) reply.log.error(error, "Stream failed");
    // OpenAI's clients raise an error for this event. There is no [DONE] after it, so
    // nobody can mistake the incomplete answer for a complete one.
    yield Buffer.from(`data: ${JSON.stringify(errorBody(describeError(error)))}\n\n`);
  }
}

/** For the log. */
const describeFailure = (error: unknown) =>
  error instanceof ProviderError
    ? { failure: error.code, reason: error.details.reason }
    : { failure: "internal_error" };

interface ChatError {
  statusCode: number;
  message: string;
  type: "invalid_request_error" | "provider_error" | "api_error";
  code: string;
  param?: string | null;
}

/** OpenAI's format for errors, so that its client libraries can read them. */
const errorBody = ({ message, type, code, param = null }: ChatError) => ({
  error: { message, type, param, code },
});

function describeError(error: unknown): ChatError {
  if (error instanceof ProviderError) {
    const { statusCode, message, code, details } = error;
    return { statusCode, message, type: "provider_error", code, param: details.param };
  }
  const type = "invalid_request_error";
  if (error instanceof InvalidRequest) {
    const { message, param } = error;
    return { statusCode: 400, message, type, code: "invalid_request", param };
  }
  // Fastify's own refusals of a body: too large, not JSON or another content type.
  const { statusCode = 500, message } = error as FastifyError;
  if (statusCode >= 400 && statusCode < 500) {
    return { statusCode, message, type, code: "invalid_request" };
  }
  const internal = { type: "api_error", code: "internal_error" } as const;
  return { statusCode: 500, message: "Something went wrong", ...internal };
}

function sendError(error: FastifyError, request: FastifyRequest, reply: FastifyReply) {
  // Refused before this route: an invalid URL or a missing API key. The application's
  // handler answers, as it does everywhere, so the answer does not reveal this route.
  if (error instanceof HttpError) throw error;

  const described = describeError(error);
  if (error instanceof ProviderError && error.details.retryAfter) {
    reply.header("retry-after", error.details.retryAfter);
  }
  if (described.code === "internal_error") request.log.error(error, "Request failed");
  return reply.code(described.statusCode).send(errorBody(described));
}
