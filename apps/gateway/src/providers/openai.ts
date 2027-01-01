import type { ChatRequest, ProviderAdapter } from "./provider-adapter.js";
import { ProviderError } from "./provider-error.js";
import { EventSplitter, isDone, isError } from "./sse.js";

const OFFICIAL_URL = "https://api.openai.com/v1";

/** Statuses that say something about the caller's own request, so the caller can fix it. */
const REQUEST_PROBLEMS = [400, 404, 413, 422];

/** After the last event, OpenAI only has to close the response. */
const CLOSE_TIMEOUT_MS = 1000;

export interface OpenAiOptions {
  /** Until the complete answer, or the first event of a stream, has arrived. */
  timeoutMs: number;
  /** Between two events of a stream. */
  streamIdleTimeoutMs: number;
  /** For tests only. Never fill this from a request, the database or the environment. */
  baseUrl?: string;
}

export function createOpenAiAdapter(options: OpenAiOptions): ProviderAdapter {
  const { baseUrl = OFFICIAL_URL } = options;

  return {
    async chat(request) {
      const connection = new Connection(request.signal);
      try {
        connection.startTimer(options.timeoutMs);
        const response = await fetch(`${baseUrl}/chat/completions`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${request.credential}`,
            "content-type": "application/json",
            accept: request.body.stream ? "text/event-stream" : "application/json",
            "x-client-request-id": request.requestId,
          },
          body: JSON.stringify(request.body),
          // Following a redirect could send the prompt to another server.
          redirect: "manual",
          signal: connection.signal,
        });
        const providerRequestId = response.headers.get("x-request-id") ?? undefined;
        if (!response.ok) throw await readFailure(response, request);

        if (!request.body.stream) {
          const json = await response.text();
          checkCompletion(json);
          connection.close();
          return { stream: false, json, providerRequestId };
        }

        const type = response.headers.get("content-type") ?? "";
        if (!response.body || !type.startsWith("text/event-stream")) {
          throw new ProviderError("provider_invalid_response", { reason: "not an event stream" });
        }
        const events = readEvents(response.body, connection, options.streamIdleTimeoutMs);
        // Waits for the first event, so that an early failure can still be a normal error.
        const first = await events.next();
        if (first.done) throw new ProviderError("provider_invalid_response");
        return { stream: true, events: prepend(first.value, events), providerRequestId };
      } catch (error) {
        const failure = connection.explain(error);
        connection.close();
        throw failure;
      }
    },
  };
}

/** One request to OpenAI. It ends when the client is gone, a timer fires or close() is called. */
class Connection {
  readonly #controller = new AbortController();
  readonly #client: AbortSignal;
  readonly #onClientGone = () => this.#controller.abort(new ProviderError("client_disconnected"));
  #timer: NodeJS.Timeout | undefined;

  constructor(client: AbortSignal) {
    this.#client = client;
    if (client.aborted) this.#onClientGone();
    else client.addEventListener("abort", this.#onClientGone, { once: true });
  }

  get signal(): AbortSignal {
    return this.#controller.signal;
  }

  startTimer(milliseconds: number): void {
    this.stopTimer();
    this.#timer = setTimeout(
      () => this.#controller.abort(new ProviderError("provider_timeout")),
      milliseconds,
    );
  }

  stopTimer(): void {
    clearTimeout(this.#timer);
  }

  /** Cancels whatever is still running. Has no effect on a response that was read to its end. */
  close(): void {
    this.stopTimer();
    this.#client.removeEventListener("abort", this.#onClientGone);
    this.#controller.abort();
  }

  /** Turns anything that was thrown while this request was running into a ProviderError. */
  explain(error: unknown): ProviderError {
    // First, because an abort makes fetch fail with errors of many different kinds.
    const reason: unknown = this.signal.reason;
    if (reason instanceof ProviderError) return reason;
    if (error instanceof ProviderError) return error;
    // Only the code. The message of a fetch error can contain the Authorization header.
    const { code } = ((error as Error).cause ?? error) as { code?: unknown };
    return new ProviderError("provider_unavailable", {
      reason: typeof code === "string" ? code : "connection failed",
    });
  }
}

/** Yields complete events. Throws if the stream ends in any other way than with [DONE]. */
async function* readEvents(
  body: ReadableStream<Uint8Array>,
  connection: Connection,
  idleTimeoutMs: number,
): AsyncGenerator<Buffer, void> {
  const reader = body.getReader();
  const splitter = new EventSplitter();
  let done = false;
  try {
    // Reads the next part only when the last one was taken. That is what slows OpenAI
    // down when the client is slow, and why no timer runs while the client is busy.
    for (;;) {
      const part = await reader.read();
      const events = part.value ? splitter.push(part.value) : [];
      // The very last event may come without its empty line.
      if (part.done && isDone(splitter.rest)) events.push(splitter.rest);

      for (const event of events) {
        if (isError(event)) {
          throw new ProviderError("provider_unavailable", { reason: "error event" });
        }
        connection.stopTimer();
        yield event;
        if (isDone(event)) {
          done = true;
          break;
        }
        connection.startTimer(idleTimeoutMs);
      }
      if (done) {
        // Lets the response end by itself, so that its connection can be used again.
        connection.startTimer(CLOSE_TIMEOUT_MS);
        while (!(await reader.read()).done);
        return;
      }
      if (part.done) {
        throw new ProviderError("provider_invalid_response", { reason: "ended without [DONE]" });
      }
    }
  } catch (error) {
    if (!done) throw connection.explain(error);
  } finally {
    connection.close();
  }
}

async function* prepend(first: Buffer, rest: AsyncGenerator<Buffer, void>): AsyncGenerator<Buffer> {
  try {
    yield first;
    yield* rest;
  } finally {
    await rest.return();
  }
}

/** Only makes sure that it is a completion. The caller gets OpenAI's own text. */
function checkCompletion(json: string): void {
  let completion: unknown;
  try {
    completion = JSON.parse(json);
  } catch {
    throw new ProviderError("provider_invalid_response", { reason: "not JSON" });
  }
  if (!Array.isArray((completion as { choices?: unknown } | null)?.choices)) {
    throw new ProviderError("provider_invalid_response", { reason: "no choices" });
  }
}

async function readFailure(response: Response, request: ChatRequest): Promise<ProviderError> {
  const { status } = response;
  const reason = `status ${status}`;
  // Seconds or a date. Anything else is not passed on.
  const retryAfter = /^[\w ,:-]{1,40}$/.exec(response.headers.get("retry-after") ?? "")?.[0];

  if (REQUEST_PROBLEMS.includes(status)) {
    const { message, param } = readErrorBody(await response.text(), request.credential);
    return new ProviderError("provider_request_rejected", {
      ...{ statusCode: status, message, param, reason },
    });
  }
  if (status === 401) return new ProviderError("provider_credential_rejected", { reason });
  if (status === 403) return new ProviderError("provider_access_denied", { reason });
  if (status === 429) return new ProviderError("provider_rate_limited", { retryAfter, reason });
  if (status === 503) {
    return new ProviderError("provider_unavailable", { statusCode: 503, retryAfter, reason });
  }
  if (status === 408 || status === 504) return new ProviderError("provider_timeout", { reason });
  if (status >= 500) return new ProviderError("provider_unavailable", { reason });
  return new ProviderError("provider_invalid_response", { reason });
}

/** OpenAI's explanation, for example which parameter a model does not support. */
function readErrorBody(text: string, credential: string): { message?: string; param?: string } {
  try {
    const { error } = JSON.parse(text) as { error?: { message?: unknown; param?: unknown } };
    const clean = (value: unknown) =>
      typeof value === "string" && value
        ? value
            .replaceAll(credential, "[redacted]")
            // Keys, organisations and projects, also when OpenAI has masked a part with *.
            .replace(/\b(sk|org|proj)[-_][\w*-]{6,}/g, "[redacted]")
            .slice(0, 1000)
        : undefined;
    return { message: clean(error?.message), param: clean(error?.param) };
  } catch {
    return {};
  }
}
