# Gateway

The API that agents call. It forwards chat requests to OpenAI with the credential of the caller's workspace. Every route needs a Sentinel API key, except the health check.

## Endpoints

| Endpoint                    | API key | Response                                                                                    |
| --------------------------- | ------- | ------------------------------------------------------------------------------------------- |
| `GET /health`               | No      | `{"status":"ok","service":"gateway"}`                                                       |
| `GET /v1/me`                | Yes     | The workspace and the API key of the caller, without any secret                             |
| `POST /v1/chat/completions` | Yes     | The same as [OpenAI's endpoint](https://platform.openai.com/docs/api-reference/chat/create) |

```sh
curl http://localhost:4000/v1/me -H "Authorization: Bearer $SENTINEL_API_KEY"
```

```json
{
  "workspace": { "id": "…", "name": "Demo" },
  "apiKey": {
    "id": "…",
    "name": "CI",
    "keyPrefix": "sntl_0123456789",
    "createdAt": "…",
    "lastUsedAt": "…",
    "expiresAt": null,
    "revokedAt": null
  }
}
```

Except for chat completions (see below), every error has the same form: `{"statusCode":401,"error":"Unauthorized","message":"Missing or invalid API key"}`. The answer is the same for a missing, wrong, revoked and expired key. The log contains the real reason.

A URL with invalid encoding, or with more than 100 characters between two slashes, gets `400` and the message `Invalid URL`. This happens before authentication and is the same for every path, so it does not show which routes exist. Node.js refuses a request that is not valid HTTP before the gateway sees it, so that answer has a different message.

Every response has an `x-request-id` header, which is also in the log. A caller can send its own: up to 128 letters, digits and `. _ : -`. Any other value is replaced. The ID goes to OpenAI as `X-Client-Request-Id`. Callers can repeat an ID, so it is not a unique key.

## Chat completions

Each workspace uses its own OpenAI API key. Save it once (see [Provider credentials](#provider-credentials)), then use any OpenAI client with the gateway's URL and a Sentinel API key:

```sh
curl http://localhost:4000/v1/chat/completions \
  -H "Authorization: Bearer $SENTINEL_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"gpt-5.4-mini","messages":[{"role":"user","content":"Hello"}]}'
```

The gateway never changes a value or the answer, and it never repeats a request. A body can have up to 10 MiB.

With `"stream": true`, events are passed on as they arrive. The response starts with the first event, so a problem before that is a normal error response. After that, a problem arrives as a last event, `data: {"error":{…}}`, and there is no `data: [DONE]`. If the client leaves, the request to OpenAI is cancelled.

### Parameters

The gateway accepts these parameters, checks their types and general limits, and passes them on unchanged. Any other parameter gets a `400` that names it. The limits come from [OpenAI's API specification](https://github.com/openai/openai-openapi).

| Parameter                                                                                                                  | Check                                                                |
| -------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| `model`                                                                                                                    | Required, up to 256 characters                                       |
| `messages`                                                                                                                 | Required, at least one, each with a known `role`                     |
| `stream`, `logprobs`, `parallel_tool_calls`, `store`                                                                       | `true` or `false`                                                    |
| `stream_options`                                                                                                           | `include_usage` and `include_obfuscation` are `true` or `false`      |
| `temperature`                                                                                                              | 0 to 2                                                               |
| `top_p`                                                                                                                    | 0 to 1                                                               |
| `presence_penalty`, `frequency_penalty`                                                                                    | -2 to 2                                                              |
| `logit_bias`                                                                                                               | Numbers from -100 to 100                                             |
| `max_tokens`, `max_completion_tokens`                                                                                      | Whole number, at least 1                                             |
| `n`                                                                                                                        | Whole number, 1 to 128                                               |
| `top_logprobs`                                                                                                             | Whole number, 0 to 20                                                |
| `seed`                                                                                                                     | Whole number, at most 53 bits                                        |
| `stop`                                                                                                                     | One text, or a list of 1 to 4                                        |
| `tools`                                                                                                                    | `function` or `custom`, with a valid name. `parameters` is an object |
| `tool_choice`                                                                                                              | `none`, `auto`, `required`, or an object that names tools            |
| `functions`, `function_call`                                                                                               | The older form of the two above                                      |
| `response_format`                                                                                                          | `text`, `json_object`, or `json_schema` with a name                  |
| `metadata`                                                                                                                 | An object with texts                                                 |
| `user`, `safety_identifier`, `prompt_cache_key`, `reasoning_effort`, `verbosity`, `service_tier`, `prompt_cache_retention` | Text                                                                 |
| `modalities`                                                                                                               | A list of texts                                                      |
| `audio`, `prediction`, `moderation`, `web_search_options`, `prompt_cache_options`                                          | An object                                                            |

An optional parameter may be `null`. It is passed on too.

**Not every model supports every parameter or value.** The gateway does not know the rules of each model. OpenAI checks them, and its explanation reaches the caller as `provider_request_rejected`. According to OpenAI's documentation (January 2027):

- Reasoning models refuse `max_tokens`. Use `max_completion_tokens`.
- Newer models refuse `n`, even `1`, and some refuse `stop`.
- With reasoning, a model can refuse `temperature` and `top_p` other than the default.
- `top_logprobs` needs `"logprobs": true`, and `stream_options` needs `"stream": true`.
- `max_tokens`, `seed`, `user`, `functions`, `function_call` and `prompt_cache_retention` are deprecated.

This is the create endpoint only, not OpenAI's complete API. The gateway does not check what is inside messages and JSON schemas. A whole number above 53 bits inside one of them loses precision, because JavaScript reads it that way. A parameter that OpenAI adds later has to be added to `src/routes/chat-request.ts` first.

### Errors

Errors use OpenAI's form: `{"error":{"message":"…","type":"…","param":null,"code":"…"}}`. Only an invalid Sentinel API key and an invalid URL get the same answer as on every other path. **A `401` is always about the Sentinel API key, never about OpenAI's.**

| Cause                                                      | Status                  | `code`                                             |
| ---------------------------------------------------------- | ----------------------- | -------------------------------------------------- |
| The body is invalid                                        | 400, 413, 415           | `invalid_request`                                  |
| The workspace has no OpenAI API key                        | 400                     | `provider_not_configured`                          |
| OpenAI answers 400, 404, 413 or 422                        | The same                | `provider_request_rejected`, with OpenAI's message |
| OpenAI answers 429                                         | 429, with `Retry-After` | `provider_rate_limited`                            |
| OpenAI answers 401                                         | 502                     | `provider_credential_rejected`                     |
| OpenAI answers 403                                         | 502                     | `provider_access_denied`                           |
| OpenAI answers 503                                         | 503, with `Retry-After` | `provider_unavailable`                             |
| OpenAI answers with another 5xx, or there is no connection | 502                     | `provider_unavailable`                             |
| OpenAI answers 408 or 504, or takes too long               | 504                     | `provider_timeout`                                 |
| OpenAI's answer makes no sense                             | 502                     | `provider_invalid_response`                        |
| The stored OpenAI API key cannot be decrypted              | 500                     | `provider_credential_unreadable`                   |
| Anything else                                              | 500                     | `internal_error`                                   |

OpenAI's messages are passed on only when they are about the caller's own request, and keys and account IDs are removed from them.

### Log

Each call writes one line when it ends, with the workspace, API key ID, model, duration, OpenAI's request ID and the kind of failure. Prompts, answers, credentials and OpenAI's messages are never logged.

### Limits

| Variable                 | Default | Meaning                                                                  |
| ------------------------ | ------- | ------------------------------------------------------------------------ |
| `PROVIDER_TIMEOUT_MS`    | 180000  | Until the complete answer, or the first event of a stream, has arrived   |
| `STREAM_IDLE_TIMEOUT_MS` | 60000   | Between two events, and how long a client may take no data from a stream |

Both must be below 300000. Use streaming for answers that take longer. During a shutdown, streams get 5 seconds to finish.

## Provider credentials

```sh
pnpm provider set --workspace WORKSPACE_ID
pnpm provider remove --workspace WORKSPACE_ID
```

`set` asks for the OpenAI API key without showing it, or reads it from standard input. It does not accept the key as an argument, because arguments end up in the shell history and in the list of processes. Running it again replaces the key. Changes take effect with the next request.

The key is stored in `provider_configs` under the name `default`. The gateway uses only that row, even if a workspace has others.

### Encryption

Credentials are encrypted with AES-256-GCM. Each encryption uses a new random nonce, and the workspace, provider, name and key version are authenticated too, so a row that is copied to another workspace cannot be decrypted. Any change to a stored value is detected, and then no request is sent.

The encryption key comes from `CREDENTIAL_ENCRYPTION_KEYS`. Without a valid value, the gateway and the command stop. This adds a new key to the root `.env` file:

```sh
printf '\nCREDENTIAL_ENCRYPTION_KEYS=1:%s\n' "$(openssl rand -base64 32)" >> .env
```

- **Keep a copy in a secret manager, apart from the database.** Whoever has both can read all credentials. Without the key, nobody can read them, and every workspace has to enter its OpenAI API key again.
- **To replace the key,** add a second one with a higher version: `1:<old>,2:<new>`. Restart every gateway. New credentials use the highest version, and old ones stay readable. Run `pnpm provider set` again for each workspace whose `encryption_key_version` is still 1. Then remove the old key.
- **If the key leaks,** also replace the OpenAI API keys themselves. Old database backups still contain them, encrypted with the leaked key.

### Adding a provider

Implement `ProviderAdapter` (`src/providers/provider-adapter.ts`) and register it in `src/server.ts`. The choice between providers belongs in `src/providers/provider-service.ts`. The route does not change. The address of a provider is always a constant in the code and never comes from a request, the database or the environment.

## API keys

A key looks like `sntl_<10 characters>_<43 characters>`. The first two parts are not secret and help people to recognise a key. The last part is 32 random bytes. The database stores only the first two parts and a SHA-256 hash of the complete key.

```sh
pnpm api-key create --name "CI" --new-workspace "Demo"
pnpm api-key create --name "CI" --workspace WORKSPACE_ID --expires-in-days 90
pnpm api-key revoke --workspace WORKSPACE_ID --id API_KEY_ID
```

`create` prints the key once. It cannot be shown again. Revoking takes effect with the next request, because every request reads the key from PostgreSQL.

There is no endpoint that creates keys. Otherwise, whoever steals one key could create more and keep access after the first is revoked.

`lastUsedAt` changes at most once a minute, which avoids a database write for every request.

## Adding a route

New routes are protected without any extra code. To open one to everyone, add `{ config: { public: true } }`.

Take the workspace only from `request.auth`, and put it in every query:

```ts
app.get<{ Params: { id: string } }>("/v1/traces/:id", async (request) => {
  const { workspaceId } = request.auth;
  const trace = await db.trace.findUnique({ where: { id: request.params.id, workspaceId } });
  if (!trace) throw notFound();
  return trace;
});
```

- Never use a workspace ID from the URL, the headers or the body.
- Answer with `notFound()` when a row belongs to another workspace, so that nobody learns that it exists.
- To change or delete a row, use `updateMany` or `deleteMany` with the same condition, and check the count.
- Before a new row points to an existing one, load that row with the workspace condition.

`test/isolation.test.ts` shows all four cases.
