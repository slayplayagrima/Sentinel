import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify, { type FastifyPluginAsync } from "fastify";
import { revokeApiKey } from "../src/auth/api-keys.js";
import { type AuthContext, requireApiKey } from "../src/auth/authenticate.js";
import { generateKey } from "../src/auth/key-format.js";
import { bearer, createGateway } from "./helpers/gateway.js";

const { app, db, log, createCaller, close } = await createGateway("authentication");
const caller = await createCaller("Main");

// Routes that only exist in this test. None of them mentions authentication.
let handlerRuns = 0;
const nested: FastifyPluginAsync = async (scope) => {
  scope.get("/nested", () => ({ runs: ++handlerRuns }));
  await scope.register(async (deeper) => {
    deeper.post("/deeper", () => ({ runs: ++handlerRuns }));
    await Promise.resolve();
  });
};
app.get("/test/context", (request) => request.auth);
app.get("/test/attack", (request) => {
  const forged = { workspaceId: "forged", apiKeyId: "forged" };
  const attacks = {
    assignment: () => Object.assign(request, { auth: forged }),
    "nested assignment": () => Object.assign(request.auth, forged),
    "new field": () => Object.assign(request.auth, { admin: true }),
    "nested deletion": () => delete (request.auth as { workspaceId?: string }).workspaceId,
    deletion: () => delete (request as { auth?: AuthContext }).auth,
    "Reflect.set": () => Reflect.set(request, "auth", forged),
    "nested Reflect.set": () => Reflect.set(request.auth, "workspaceId", "forged"),
    "defineProperty value": () => Object.defineProperty(request, "auth", { value: forged }),
    "defineProperty getter": () => Object.defineProperty(request, "auth", { get: () => forged }),
    "nested defineProperty": () =>
      Object.defineProperty(request.auth, "workspaceId", { value: "forged" }),
  };
  return Object.entries(attacks).map(([name, attack]) => {
    let result: unknown;
    try {
      result = attack();
    } catch (error) {
      result = (error as Error).name;
    }
    // After every attempt, so that a later one cannot hide an earlier success.
    return { name, result, auth: request.auth };
  });
});
app.get("/test/public", { config: { public: true } }, (request) => request.auth);
await app.register(nested, { prefix: "/test" });
await app.ready();

const unauthorized = {
  statusCode: 401,
  error: "Unauthorized",
  message: "Missing or invalid API key",
};
const lastUse = async (id: string) =>
  (await db.apiKey.findUniqueOrThrow({ where: { id } })).lastUsedAt;

await test("a valid key gets the workspace and key it belongs to", async () => {
  assert.equal(await lastUse(caller.apiKey.id), null);
  const response = await app.inject({ url: "/v1/me", headers: caller.headers });
  assert.equal(response.statusCode, 200);
  const { workspace, apiKey } = response.json<Record<string, Record<string, unknown>>>();
  assert.deepEqual(workspace, { id: caller.workspace.id, name: "Main" });
  assert.deepEqual(Object.keys(apiKey!).sort(), [
    ...["createdAt", "expiresAt", "id", "keyPrefix", "lastUsedAt", "name", "revokedAt"],
  ]);
  assert.equal(apiKey!.id, caller.apiKey.id);
  assert.ok(await lastUse(caller.apiKey.id));
});

await test("every kind of bad credential gets the same answer", async () => {
  const revoked = await createCaller("Revoked");
  await revokeApiKey(db, { workspaceId: revoked.workspace.id, id: revoked.apiKey.id });
  const expired = await createCaller("Expired");
  await db.$executeRaw`
    UPDATE api_keys SET created_at = now() - interval '2 days', expires_at = now() - interval '1 day'
    WHERE id = ${expired.apiKey.id}::uuid`;

  const wrongSecret = `${caller.apiKey.keyPrefix}_${generateKey().key.slice(-43)}`;
  for (const [name, headers] of Object.entries({
    missing: {},
    empty: { authorization: "" },
    "no scheme": { authorization: caller.key },
    "wrong scheme": { authorization: `Basic ${caller.key}` },
    "two keys": { authorization: `Bearer ${caller.key} ${caller.key}` },
    "other header": { "x-api-key": caller.key },
    malformed: bearer("abc"),
    "very long": bearer("a".repeat(8000)),
    unknown: bearer(generateKey().key),
    "wrong secret": bearer(wrongSecret),
    revoked: revoked.headers,
    expired: expired.headers,
  })) {
    const response = await app.inject({ url: "/v1/me", headers });
    assert.equal(response.statusCode, 401, name);
    assert.deepEqual(response.json(), unauthorized, name);
    assert.equal(response.headers["www-authenticate"], "Bearer", name);
  }
  assert.equal(await lastUse(revoked.apiKey.id), null);
  assert.equal(await lastUse(expired.apiKey.id), null);
});

await test("a key stops working as soon as it is revoked", async () => {
  const { headers, workspace, apiKey } = await createCaller("Short-lived");
  assert.equal((await app.inject({ url: "/v1/me", headers })).statusCode, 200);
  await revokeApiKey(db, { workspaceId: workspace.id, id: apiKey.id });
  assert.equal((await app.inject({ url: "/v1/me", headers })).statusCode, 401);
});

await test("only the health check is public", async () => {
  for (const method of ["GET", "HEAD"] as const) {
    assert.equal((await app.inject({ method, url: "/health" })).statusCode, 200);
  }
  const response = await app.inject({ url: "/health", headers: bearer("invalid") });
  assert.deepEqual(response.json(), { status: "ok", service: "gateway" });
});

await test("routes in nested plugins are protected and their handlers do not run", async () => {
  const requests = [
    { method: "GET", url: "/test/nested" },
    { method: "HEAD", url: "/test/nested" },
    { method: "POST", url: "/test/deeper" },
  ] as const;
  for (const request of requests) {
    assert.equal((await app.inject(request)).statusCode, 401);
  }
  assert.equal(handlerRuns, 0);
  for (const request of requests) {
    assert.equal((await app.inject({ ...request, headers: caller.headers })).statusCode, 200);
  }
  assert.equal(handlerRuns, 3);
});

await test("a route that was added before the protection is protected too", async () => {
  const early = Fastify();
  early.get("/early", () => "secret");
  await early.register(async (scope) => {
    scope.get("/early-plugin", () => "secret");
    await Promise.resolve();
  });
  requireApiKey(early, db);
  for (const url of ["/early", "/early-plugin"]) {
    const response = await early.inject(url);
    assert.equal(response.statusCode, 401, url);
    assert.ok(!response.body.includes("secret"));
  }
  await early.close();
});

await test("authentication comes before the request body is read", async () => {
  const headers = { "content-type": "application/json" };
  const request = { method: "POST", url: "/test/deeper", payload: "{ not json" } as const;
  assert.equal((await app.inject({ ...request, headers })).statusCode, 401);
  const withKey = { ...headers, ...caller.headers };
  assert.equal((await app.inject({ ...request, headers: withKey })).statusCode, 400);
});

await test("other spellings of a path do not avoid authentication", async () => {
  for (const url of [
    ...["/v1/me/", "//v1/me", "/V1/ME", "/v1/%6de", "/v1/me?public=true", "/v1/me;x", "/v1//me"],
    ...["/health/../v1/me", "/health/%2e%2e/v1/me", "/v1/me%00", "/unknown", "/"],
  ]) {
    for (const method of ["GET", "HEAD", "POST", "OPTIONS"] as const) {
      const { statusCode } = await app.inject({ method, url });
      assert.equal(statusCode, 401, `${method} ${url}`);
    }
  }
  const headers = { ...caller.headers };
  assert.equal((await app.inject({ url: "/unknown", headers })).statusCode, 404);
});

await test("a handler sees the verified context", async () => {
  const { headers } = caller;
  assert.deepEqual((await app.inject({ url: "/test/context", headers })).json(), {
    ...{ workspaceId: caller.workspace.id, apiKeyId: caller.apiKey.id },
  });
  // A public route has no context, even when the caller sends a valid key.
  assert.equal((await app.inject({ url: "/test/public", headers })).statusCode, 500);
});

await test("a handler cannot change or replace the context", async () => {
  const response = await app.inject({ url: "/test/attack", headers: caller.headers });
  const attempts = response.json<{ name: string; result: unknown; auth: AuthContext }[]>();
  assert.equal(attempts.length, 10);
  for (const { name, result, auth } of attempts) {
    // Reflect.set reports a failure by returning false. Everything else throws.
    assert.equal(result, name.includes("Reflect") ? false : "TypeError", name);
    assert.deepEqual(
      auth,
      { workspaceId: caller.workspace.id, apiKeyId: caller.apiKey.id },
      `after ${name}`,
    );
  }
});

await test("a failed update of the last use does not refuse a valid key", async () => {
  const { headers } = await createCaller("Read-only");
  await db.$executeRaw`
    CREATE FUNCTION refuse() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE 'refused'; END $$`;
  await db.$executeRaw`
    CREATE TRIGGER refuse BEFORE UPDATE ON api_keys FOR EACH ROW EXECUTE FUNCTION refuse()`;
  try {
    assert.equal((await app.inject({ url: "/v1/me", headers })).statusCode, 200);
  } finally {
    await db.$executeRaw`DROP TRIGGER refuse ON api_keys`;
  }
  assert.match(log.join(""), /Could not update the last use/);
});

await test("a database failure refuses the request without details", async () => {
  await db.$executeRaw`ALTER TABLE api_keys RENAME TO api_keys_away`;
  try {
    const response = await app.inject({ url: "/v1/me", headers: caller.headers });
    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.json(), {
      ...{ statusCode: 500, error: "Internal Server Error", message: "Something went wrong" },
    });
    assert.equal((await app.inject("/health")).statusCode, 200);
  } finally {
    await db.$executeRaw`ALTER TABLE api_keys_away RENAME TO api_keys`;
  }
});

await test("the log explains a refusal but contains no key and no hash", async () => {
  const { key, headers } = caller;
  await app.inject({ url: `/v1/me?key=${key}`, headers });
  await app.inject({ url: `/unknown/${key}`, headers });
  const text = log.join("");
  for (const reason of ["missing", "malformed", "unknown", "revoked", "expired"]) {
    assert.ok(text.includes(`"reason":"${reason}"`), reason);
  }
  assert.match(text, /\[redacted API key\]/);

  const secret = key.slice(-43);
  const { keyHash } = await db.apiKey.findUniqueOrThrow({ where: { id: caller.apiKey.id } });
  const hash = Buffer.from(keyHash);
  for (const encoding of ["hex", "base64", "base64url"] as const) {
    assert.ok(!text.includes(hash.toString(encoding)), encoding);
  }
  assert.ok(!text.includes(JSON.stringify([...hash]).slice(1, -1)));
  assert.ok(!text.includes(secret));
  assert.ok(!text.toLowerCase().includes("bearer"));
});

// Runs even after a failed test.
await close();
