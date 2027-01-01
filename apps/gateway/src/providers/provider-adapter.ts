/** The fields that the gateway reads itself. The adapter gets all of them. */
export interface ChatRequestBody {
  model: string;
  messages: unknown[];
  stream?: boolean | null;
  [parameter: string]: unknown;
}

export interface ChatRequest {
  body: ChatRequestBody;
  /** The decrypted credential. Never log it or put it in an error. */
  credential: string;
  requestId: string;
  /** Aborted when the client is gone. The adapter must then stop the provider's work. */
  signal: AbortSignal;
}

export type ChatResult = { providerRequestId?: string } & (
  | { stream: false; json: string }
  /** Each item is one or more complete events, in the format of OpenAI's API. */
  | { stream: true; events: AsyncIterable<Buffer> }
);

/**
 * One per provider. To add a provider, implement this and register it in server.ts.
 * Requests and results use OpenAI's format, so another adapter has to translate.
 */
export interface ProviderAdapter {
  /**
   * Resolves when the answer, or the first event of a stream, has arrived. Any
   * problem before that is an ordinary rejection. Throws only ProviderError.
   */
  chat: (request: ChatRequest) => Promise<ChatResult>;
}
