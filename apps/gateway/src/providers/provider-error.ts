/**
 * Everything that can go wrong between the gateway and a provider. The messages are
 * our own, because a provider's text can name its account or part of its key.
 * No entry uses 401, so a caller never mistakes one for a bad Sentinel API key.
 */
const FAILURES = {
  provider_not_configured: [400, "This workspace has no API key for the model provider"],
  provider_request_rejected: [400, "The provider rejected the request"],
  provider_rate_limited: [429, "The provider refused the request because of a rate or spend limit"],
  provider_credential_unreadable: [500, "The stored API key for the provider cannot be used"],
  provider_credential_rejected: [502, "The provider rejected the API key of this workspace"],
  provider_access_denied: [502, "The provider denied access for this workspace"],
  provider_invalid_response: [502, "The provider sent an invalid response"],
  provider_unavailable: [502, "The provider is not available"],
  provider_timeout: [504, "The provider did not answer in time"],
  // Only for the log, because nobody is left to receive it. 499 is the usual code for this.
  client_disconnected: [499, "The client closed the connection"],
} as const satisfies Record<string, readonly [statusCode: number, message: string]>;

export type FailureCode = keyof typeof FAILURES;

interface Details {
  /** Replaces the status code of the table. */
  statusCode?: number;
  /** Replaces the message of the table. It must be safe to show. */
  message?: string;
  /** The request field that caused the problem. */
  param?: string;
  /** The provider's Retry-After header. */
  retryAfter?: string;
  /** For the log only. Never put a provider's text or a caught message in here. */
  reason?: string;
}

/** The one form in which every provider's problems reach the rest of the gateway. */
export class ProviderError extends Error {
  readonly statusCode: number;

  constructor(
    readonly code: FailureCode,
    readonly details: Details = {},
  ) {
    const [statusCode, message] = FAILURES[code];
    super(details.message ?? message);
    this.statusCode = details.statusCode ?? statusCode;
  }
}
