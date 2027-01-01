import assert from "node:assert/strict";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { connect } from "node:net";
import { test } from "node:test";
import { createGateway } from "./helpers/gateway.js";

const { app, log, createCaller, close } = await createGateway("invalid_url");
const { key } = await createCaller("Main");

// Routes that only exist in this test, because the gateway has no route with a parameter yet.
let handlerRuns = 0;
app.get<{ Params: { id: string } }>("/test/items/:id", ({ params }) => {
  handlerRuns++;
  return { length: params.id.length };
});
await app.listen({ host: "127.0.0.1", port: 0 });
const { port } = app.server.address() as AddressInfo;

/** Sends the exact bytes through a real connection. HTTP clients would correct the URL first. */
async function sendRaw(text: string): Promise<{ status: number; headers: string; body: string }> {
  const socket = connect(port, "127.0.0.1");
  let response = "";
  socket.setEncoding("utf8").on("data", (chunk: string) => (response += chunk));
  socket.write(text);
  await once(socket, "close");
  const [headers = "", body = ""] = response.split("\r\n\r\n");
  return { status: Number(headers.split(" ")[1]), headers, body };
}

const send = (url: string, { method = "GET", withKey = false } = {}) =>
  sendRaw(
    `${method} ${url} HTTP/1.1\r\nHost: localhost\r\nConnection: close\r\n` +
      `${withKey ? `Authorization: Bearer ${key}\r\n` : ""}\r\n`,
  );

const invalidUrl = { statusCode: 400, error: "Bad Request", message: "Invalid URL" };
const long = "a".repeat(101);

await test("an invalid URL gets one answer that repeats nothing", async () => {
  const answers = new Set<string>();
  for (const url of [
    // Invalid encoding: not hexadecimal, cut off, and not UTF-8.
    ...["/%zz", "/v1/%zz", "/v1/me%", "/health/%", "/test/items/%ff", `/${key}/%zz?key=${key}`],
    // Too long: a route with a parameter, a known path, an unknown path and a public one.
    ...[`/test/items/${long}`, `/v1/me/${long}`, `/unknown/${long}`, `/health/${long}`],
    ...[`/test/items/${key}${key}`, `/test/items/${"a".repeat(10_000)}`],
  ]) {
    for (const withKey of [false, true]) {
      const { status, headers, body } = await send(url, { withKey });
      assert.equal(status, 400, url);
      assert.deepEqual(JSON.parse(body), invalidUrl, url);
      assert.match(headers, /^x-request-id: \S+/im);
      answers.add(headers.replace(/^(Date|x-request-id): .*$/gim, "") + body);
    }
  }
  // Identical headers too. A difference would show which paths belong to a route.
  assert.equal(answers.size, 1);
  assert.equal(handlerRuns, 0);
});

await test("other methods get the same answer", async () => {
  for (const url of ["/%zz", `/test/items/${long}`, `/unknown/${long}`]) {
    for (const method of ["POST", "DELETE", "OPTIONS"]) {
      const { status, body } = await send(url, { method });
      assert.equal(status, 400, `${method} ${url}`);
      assert.deepEqual(JSON.parse(body), invalidUrl);
    }
    assert.equal((await send(url, { method: "HEAD" })).body, "");
  }
});

await test("valid URLs behave as before", async () => {
  const longest = "a".repeat(100);
  const expected: [url: string, withoutKey: number, withKey: number][] = [
    ["/health", 200, 200],
    // The limit is about the path. A query may be longer, and its encoding is not checked.
    [`/health?x=${long}/${long}&y=%zz`, 200, 200],
    ["/v1/me", 401, 200],
    ["/v1/%6de", 401, 200],
    [`/test/items/${longest}`, 401, 200],
    [`/unknown/${longest}`, 401, 404],
    ["/unknown", 401, 404],
    ["/v1/me/", 401, 404],
  ];
  for (const [url, withoutKey, withKey] of expected) {
    assert.equal((await send(url)).status, withoutKey, `${url} without a key`);
    assert.equal((await send(url, { withKey: true })).status, withKey, `${url} with a key`);
  }
  assert.equal(handlerRuns, 1);
});

await test("broken HTTP is refused, and neither the answer nor the log contains the key", async () => {
  const before = log.length;
  const authorization = `Authorization: Bearer ${key}\r\n`;
  for (const [request, status] of [
    [`GET /with space/${key} HTTP/1.1\r\n${authorization}\r\n`, 400],
    [`UNKNOWN /${key} HTTP/1.1\r\n${authorization}\r\n`, 400],
    [`GET /health HTTP/1.1\r\n${authorization}broken header\r\n\r\n`, 400],
    [`GET /health HTTP/1.1\r\n${authorization}X: ${"a".repeat(20_000)}\r\n\r\n`, 431],
  ] as const) {
    const response = await sendRaw(request);
    assert.equal(response.status, status);
    assert.ok(!response.body.includes(key));
  }
  assert.ok(log.length > before, "the refusals are logged");
});

await test("the log contains no key, not even as a list of bytes", () => {
  const text = log.join("");
  assert.ok(!text.includes(key.slice(-43)));
  assert.ok(!text.includes([...Buffer.from(key)].join(",")));
  assert.ok(!text.includes("rawPacket"));
});

// Runs even after a failed test.
await close();
