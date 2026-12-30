# Gateway

The API that agents call. Every route needs an API key, except the health check.

## Endpoints

| Endpoint      | API key | Response                                                        |
| ------------- | ------- | --------------------------------------------------------------- |
| `GET /health` | No      | `{"status":"ok","service":"gateway"}`                           |
| `GET /v1/me`  | Yes     | The workspace and the API key of the caller, without any secret |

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

Every error has the same form: `{"statusCode":401,"error":"Unauthorized","message":"Missing or invalid API key"}`. The answer is the same for a missing, wrong, revoked and expired key. The log contains the real reason.

A URL with invalid encoding, or with more than 100 characters between two slashes, gets `400` and the message `Invalid URL`. This happens before authentication and is the same for every path, so it does not show which routes exist. Node.js refuses a request that is not valid HTTP before the gateway sees it, so that answer has a different message.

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
