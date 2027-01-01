import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createGateway } from "./helpers/gateway.js";
import { sendJson, startProvider } from "./helpers/provider.js";

const provider = await startProvider();
const { app, db, log, createCaller, close } = await createGateway("chat", {
  providerUrl: provider.url,
  timeoutMs: 300,
});
const secretA = `test-provider-a-${randomUUID()}`;
const secretB = `test-provider-b-${randomUUID()}`;
const [a, b, unconfigured] = [
  await createCaller("A", secretA),
  await createCaller("B", secretB),
  await createCaller("Unconfigured"),
];
const gateway = await app.listen({ host: "127.0.0.1", port: 0 });

const PROMPT = "a prompt that must stay private";
const ANSWER = "an answer that must stay private";
const body = { model: "gpt-test", messages: [{ role: "user", content: PROMPT }] };
const completion = {
  ...{ id: "chatcmpl-1", object: "chat.completion", created: 1, model: "gpt-test-2027" },
  choices: [{ index: 0, message: { role: "assistant", content: ANSWER }, finish_reason: "stop" }],
  usage: { prompt_tokens: 5, completion_tokens: 7, total_tokens: 12 },
  a_field_from_the_future: { nested: [1, null] },
};

interface Call {
  caller?: { headers: Record<string, string> };
  headers?: Record<string, string>;
  payload?: unknown;
}
const post = ({ caller = a, headers = {}, payload = body }: Call = {}) =>
  fetch(`${gateway}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...caller.headers, ...headers },
    body: typeof payload === "string" ? payload : JSON.stringify(payload),
  });
const errorOf = async (response: Response) =>
  ((await response.json()) as { error: Record<string, unknown> }).error;

await test("a request reaches the provider unchanged and its answer comes back unchanged", async () => {
  // Spaces and the order of fields would change if the gateway rebuilt the answer.
  const text = JSON.stringify(completion, null, 3);
  provider.answer((response) => {
    response.setHeader("x-request-id", "req_provider");
    response.writeHead(200, { "content-type": "application/json", "set-cookie": "a=b" }).end(text);
  });
  const payload = {
    ...body,
    ...{ temperature: 0.2, seed: 7, stop: null, stream: false, metadata: { team: "x" } },
    tools: [{ type: "function", function: { name: "f", parameters: { type: "object" } } }],
  };
  const response = await post({ payload });
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type")!, /^application\/json/);
  assert.equal(response.headers.get("set-cookie"), null);
  assert.equal(await response.text(), text);

  const received = provider.requests.at(-1)!;
  assert.equal(received.method, "POST");
  assert.equal(received.url, "/v1/chat/completions");
  assert.deepEqual(received.body, payload);
  assert.equal(received.headers.authorization, `Bearer ${secretA}`);
  // Nothing else about the caller is passed on.
  assert.ok(!JSON.stringify(received.headers).includes("sntl_"));
});

await test("the API key alone decides which provider credential is used", async () => {
  provider.answer((response) => sendJson(response, 200, completion));
  const id = b.workspace.id;
  const headers = {
    "x-workspace-id": id,
    "openai-organization": "other",
    "x-base-url": "http://x",
  };
  await post({ caller: a, headers });
  const fromA = provider.requests.at(-1)!;
  assert.equal(fromA.headers.authorization, `Bearer ${secretA}`);
  assert.equal(fromA.headers["openai-organization"], undefined);
  await post({ caller: b });
  assert.equal(provider.requests.at(-1)!.headers.authorization, `Bearer ${secretB}`);

  // In parallel too.
  const before = provider.requests.length;
  await Promise.all(
    Array.from({ length: 30 }, (_, index) =>
      post({ caller: index % 2 ? a : b, payload: { ...body, user: index % 2 ? "a" : "b" } }),
    ),
  );
  const parallel = provider.requests.slice(before);
  assert.equal(parallel.length, 30);
  for (const { headers, body } of parallel) {
    assert.equal(headers.authorization, `Bearer ${body.user === "a" ? secretA : secretB}`);
  }
});

await test("without a valid API key nothing reaches the provider", async () => {
  const before = provider.requests.length;
  const credentials: Record<string, string>[] = [
    {},
    { authorization: "Bearer wrong" },
    { authorization: secretA },
  ];
  for (const headers of credentials) {
    // Not JSON, to show that the body is not even read.
    const response = await post({ caller: { headers: {} }, headers, payload: "{" });
    assert.equal(response.status, 401);
    assert.equal(response.headers.get("www-authenticate"), "Bearer");
    // The same answer as everywhere, so it does not reveal that this route exists.
    assert.deepEqual(await response.json(), {
      ...{ statusCode: 401, error: "Unauthorized", message: "Missing or invalid API key" },
    });
  }
  assert.equal(provider.requests.length, before);
});

await test("an invalid request is explained and not sent", async () => {
  const before = provider.requests.length;
  const messages = body.messages;
  for (const [payload, param] of [
    ["{", null],
    ["[]", null],
    ["null", null],
    [{ messages }, "model"],
    [{ model: " ", messages }, "model"],
    [{ model: 5, messages }, "model"],
    [{ model: "m" }, "messages"],
    [{ model: "m", messages: [] }, "messages"],
    [{ model: "m", messages: [{ role: "user" }, "text"] }, "messages[1]"],
    [{ model: "m", messages: [{ content: "x" }] }, "messages[0].role"],
    [{ ...body, stream: "true" }, "stream"],
    [`{"model":"m","messages":[{"role":"user"}],"seed":9007199254740993}`, "seed"],
    // None of these can choose a server, a credential or a workspace.
    [{ ...body, base_url: "http://127.0.0.1" }, "base_url"],
    [{ ...body, api_key: "x" }, "api_key"],
    [{ ...body, workspaceId: b.workspace.id }, "workspaceId"],
  ] as const) {
    const response = await post({ payload });
    assert.equal(response.status, 400, JSON.stringify(payload));
    const { type, code, param: actual, message } = await errorOf(response);
    assert.deepEqual([type, code, actual], ["invalid_request_error", "invalid_request", param]);
    assert.ok(message);
  }
  const wrongType = await post({ headers: { "content-type": "text/plain" } });
  assert.equal(wrongType.status, 400);
  const tooLarge = await post({ payload: { ...body, user: "x".repeat(11 * 1024 * 1024) } });
  assert.equal(tooLarge.status, 413);
  assert.equal(provider.requests.length, before);
});

await test("a workspace without a provider credential gets a clear error", async () => {
  const response = await post({ caller: unconfigured });
  assert.equal(response.status, 400);
  assert.equal((await errorOf(response)).code, "provider_not_configured");
});

await test("provider errors keep a useful status and lose unsafe details", async () => {
  const leak = `Incorrect API key provided: ${secretA}, org-abcdef123456`;
  for (const [status, expected, code] of [
    [400, 400, "provider_request_rejected"],
    [404, 404, "provider_request_rejected"],
    [422, 422, "provider_request_rejected"],
    [401, 502, "provider_credential_rejected"],
    [403, 502, "provider_access_denied"],
    [429, 429, "provider_rate_limited"],
    [500, 502, "provider_unavailable"],
    [503, 503, "provider_unavailable"],
    [504, 504, "provider_timeout"],
    [302, 502, "provider_invalid_response"],
    [418, 502, "provider_invalid_response"],
  ] as const) {
    provider.answer((response) => {
      response.setHeader("retry-after", "20").setHeader("location", `${provider.url}/other`);
      sendJson(response, status, { error: { message: leak, param: "model", code: "x" } });
    });
    const before = provider.requests.length;
    const response = await post();
    assert.equal(response.status, expected, `provider status ${status}`);
    const text = await response.text();
    const { error } = JSON.parse(text) as { error: Record<string, unknown> };
    assert.equal(error.code, code);
    assert.equal(error.type, "provider_error");
    assert.ok(!text.includes(secretA) && !text.includes("org-abcdef"), text);
    const retryAfter = [429, 503].includes(status) ? "20" : null;
    assert.equal(response.headers.get("retry-after"), retryAfter);
    // Not repeated, because every attempt can cost money, and no redirect is followed.
    assert.equal(provider.requests.length, before + 1);
  }
});

await test("the provider's explanation of a rejected request reaches the caller", async () => {
  const message = "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead.";
  provider.answer((response) =>
    sendJson(response, 400, { error: { message, param: "max_tokens", type: "x" } }),
  );
  const error = await errorOf(await post());
  assert.equal(error.message, message);
  assert.equal(error.param, "max_tokens");

  provider.answer((response) => response.writeHead(400).end("<html>"));
  assert.equal((await errorOf(await post())).message, "The provider rejected the request");
});

await test("invalid, missing and slow answers become safe errors", async () => {
  type Answer = Parameters<typeof provider.answer>[0];
  for (const [name, answer, status, code] of [
    ["not JSON", (r) => r.end("<html>"), 502, "provider_invalid_response"],
    ["JSON null", (r) => r.end("null"), 502, "provider_invalid_response"],
    ["no choices", (r) => r.end("{}"), 502, "provider_invalid_response"],
    ["empty", (r) => r.end(), 502, "provider_invalid_response"],
    ["connection closed", (r) => r.destroy(), 502, "provider_unavailable"],
    [
      "closed halfway",
      (r) => r.writeHead(200, { "content-length": 99 }).write("{", () => r.destroy()),
      ...([502, "provider_unavailable"] as const),
    ],
    ["no answer", () => {}, 504, "provider_timeout"],
    ["never finished", (r) => r.writeHead(200).write("{"), 504, "provider_timeout"],
  ] as [string, Answer, number, string][]) {
    provider.answer(answer);
    const response = await post();
    assert.equal(response.status, status, name);
    assert.equal((await errorOf(response)).code, code, name);
  }
});

await test("a credential that cannot be decrypted is never sent", async () => {
  const before = provider.requests.length;
  const broken = await createCaller("Broken", secretA);
  await db.providerConfig.updateMany({
    where: { workspaceId: broken.workspace.id },
    data: { credentialAuthTag: Buffer.alloc(16) },
  });
  const response = await post({ caller: broken });
  assert.equal(response.status, 500);
  assert.equal((await errorOf(response)).code, "provider_credential_unreadable");
  assert.equal(provider.requests.length, before);
});

await test("every response has a request ID, and the provider gets the same one", async () => {
  provider.answer((response) => sendJson(response, 200, completion));
  const sent = async (id?: string) => {
    const response = await post({ headers: id === undefined ? {} : { "x-request-id": id } });
    const returned = response.headers.get("x-request-id")!;
    assert.equal(provider.requests.at(-1)!.headers["x-client-request-id"], returned);
    return returned;
  };
  assert.equal(await sent("my-request.1"), "my-request.1");
  const generated = [await sent(), await sent()];
  assert.match(generated[0]!, /^[0-9a-f-]{36}$/);
  assert.notEqual(generated[0], generated[1]);
  // Too long, unusual characters, or a Sentinel API key by mistake.
  for (const id of ["", "x".repeat(129), 'a"b', "a b", a.key]) {
    assert.match(await sent(id), /^[0-9a-f-]{36}$/);
  }
  for (const [path, status] of [
    ["/health", 200],
    ["/v1/me", 401],
    ["/%zz", 400],
  ] as const) {
    const response = await fetch(`${gateway}${path}`, { headers: { "x-request-id": "my-id" } });
    assert.equal(response.status, status);
    assert.equal(response.headers.get("x-request-id"), "my-id");
  }
});

await test("the log describes each call but contains no secret and no content", () => {
  const text = log.join("");
  const calls = log
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .filter((line) => line.msg === "Chat completion ended");
  const first = calls[0]!;
  assert.equal(first.workspaceId, a.workspace.id);
  assert.equal(first.apiKeyId, a.apiKey.id);
  assert.equal(first.providerRequestId, "req_provider");
  assert.deepEqual([first.provider, first.model, first.stream], ["openai", "gpt-test", false]);
  assert.equal(typeof first.durationMs, "number");
  for (const failure of ["provider_timeout", "provider_rate_limited", "provider_not_configured"]) {
    assert.ok(
      calls.some((call) => call.failure === failure),
      failure,
    );
  }
  for (const secret of [secretA, secretB, a.key, b.key, PROMPT, ANSWER, "Incorrect API key"]) {
    assert.ok(!text.includes(secret), secret.slice(0, 20));
  }
  assert.ok(!text.toLowerCase().includes("bearer"));
});

// Runs even after a failed test.
await close();
provider.close();
