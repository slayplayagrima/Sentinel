import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { request as httpRequest, type IncomingMessage, type ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { text } from "node:stream/consumers";
import { test } from "node:test";
import { createGateway } from "./helpers/gateway.js";
import { chunk, DONE, sendJson, startEvents, startProvider, waitFor } from "./helpers/provider.js";

const IDLE_TIMEOUT_MS = 400;
const provider = await startProvider();
const { app, log, createCaller, close } = await createGateway("streaming", {
  providerUrl: provider.url,
  timeoutMs: 400,
  streamIdleTimeoutMs: IDLE_TIMEOUT_MS,
});
const secret = `test-provider-${randomUUID()}`;
const caller = await createCaller("Main", secret);
const gateway = await app.listen({ host: "127.0.0.1", port: 0 });

const payload = { model: "gpt-test", messages: [{ role: "user", content: "hi" }], stream: true };

/** Plain HTTP, because fetch() hides when data arrives and how a connection ends. */
async function open(): Promise<IncomingMessage> {
  const request = httpRequest(`${gateway}/v1/chat/completions`, {
    method: "POST",
    agent: false,
    headers: { "content-type": "application/json", ...caller.headers },
  });
  request.end(JSON.stringify(payload));
  const [response] = (await once(request, "response")) as [IncomingMessage];
  // A response that is cut off fails too, and the tests look at the response.
  request.on("error", () => {});
  return response;
}
const nextText = async (response: IncomingMessage) =>
  String(((await once(response, "data")) as [Buffer])[0]);
const openOnGateway = () =>
  new Promise<number>((resolve) => app.server.getConnections((_error, count) => resolve(count)));
const lastCall = () =>
  log
    .map((line) => JSON.parse(line) as Record<string, unknown>)
    .findLast((line) => line.msg === "Chat completion ended");
/** The answer of the provider for the next request, so that a test can control it. */
const nextAnswer = () =>
  new Promise<ServerResponse>((resolve) => provider.answer((response) => resolve(response)));

await test("events arrive one by one, unchanged, until [DONE]", async () => {
  const answering = nextAnswer();
  const opening = open();
  const upstream = await answering;
  startEvents(upstream).write(chunk("one"));
  const response = await opening;
  assert.equal(response.statusCode, 200);
  assert.match(response.headers["content-type"]!, /^text\/event-stream/);
  assert.equal(response.headers["cache-control"], "no-cache");
  assert.ok(response.headers["x-request-id"]);
  assert.equal(provider.requests.at(-1)!.body.stream, true);

  // Each event is written only after the last one has arrived at the client.
  assert.equal(await nextText(response), chunk("one"));
  for (const event of [
    chunk("zwei ü 🙂"),
    ": comment\n\n",
    `event: x\r\nid: 1\r\ndata: {}\r\n\r\n`,
  ]) {
    upstream.write(event);
    assert.equal(await nextText(response), event);
  }
  upstream.end(DONE);
  assert.equal(await text(response), DONE);
  assert.ok(response.complete);
  await waitFor(() => lastCall()?.stream === true, "the log line");
  assert.equal(lastCall()!.failure, undefined);
});

await test("events that the network split anywhere are complete for the client", async () => {
  const whole = chunk("ü🙂") + chunk("two") + DONE;
  provider.answer(async (response) => {
    startEvents(response);
    for (const byte of Buffer.from(whole)) {
      response.write(Buffer.of(byte));
      await new Promise((resolve) => setImmediate(resolve));
    }
    response.end();
  });
  const response = await open();
  const parts: string[] = [];
  for await (const part of response) parts.push(String(part));
  assert.equal(parts.join(""), whole);
  assert.ok(
    parts.every((part) => part.endsWith("\n\n")),
    "only complete events",
  );
});

await test("a stream ends after [DONE], also if the provider keeps its connection open", async () => {
  provider.answer((response) => startEvents(response).write(chunk("one") + DONE));
  const response = await open();
  assert.equal(await text(response), chunk("one") + DONE);
  assert.equal(lastCall()!.failure, undefined);
});

await test("a problem before the first event is a normal error", async () => {
  type Answer = Parameters<typeof provider.answer>[0];
  for (const [name, answer, status, code] of [
    ["429", (r) => sendJson(r, 429, {}), 429, "provider_rate_limited"],
    ["401", (r) => sendJson(r, 401, {}), 502, "provider_credential_rejected"],
    ["JSON instead of events", (r) => sendJson(r, 200, {}), 502, "provider_invalid_response"],
    ["no event", (r) => startEvents(r).end(), 502, "provider_invalid_response"],
    [
      "error as first event",
      (r) => startEvents(r).end('data: {"error":{"message":"x"}}\n\n'),
      ...([502, "provider_unavailable"] as const),
    ],
    ["headers only", (r) => startEvents(r).flushHeaders(), 504, "provider_timeout"],
    ["half an event", (r) => startEvents(r).write("data: {"), 504, "provider_timeout"],
  ] as [string, Answer, number, string][]) {
    provider.answer(answer);
    const response = await open();
    assert.equal(response.statusCode, status, name);
    assert.match(response.headers["content-type"]!, /^application\/json/);
    const body = JSON.parse(await text(response)) as { error: { code: string } };
    assert.equal(body.error.code, code, name);
  }
});

await test("a problem after the first event becomes an event, without [DONE]", async () => {
  const leak = `data: {"error":{"message":"key ${secret}"}}\n\n`;
  type Continue = (response: ServerResponse) => unknown;
  for (const [name, next, code] of [
    ["connection lost", (r) => r.destroy(), "provider_unavailable"],
    ["lost inside an event", (r) => r.write("data: {", () => r.destroy()), "provider_unavailable"],
    ["ended early", (r) => r.end(), "provider_invalid_response"],
    ["ended inside an event", (r) => r.end("data: {"), "provider_invalid_response"],
    ["error event", (r) => r.write(leak), "provider_unavailable"],
    ["silence", () => {}, "provider_timeout"],
  ] as [string, Continue, string][]) {
    const answering = nextAnswer();
    const opening = open();
    const upstream = await answering;
    startEvents(upstream).write(chunk("one"));
    const response = await opening;
    assert.equal(await nextText(response), chunk("one"), name);
    next(upstream);

    const rest = await text(response);
    assert.equal(response.statusCode, 200);
    assert.ok(response.complete, `${name}: the response ends properly`);
    assert.match(rest, /^data: \{"error":.*\}\n\n$/, name);
    const { error } = JSON.parse(rest.slice(6)) as { error: { code: string } };
    assert.equal(error.code, code, name);
    assert.equal(lastCall()!.failure, code, name);
  }
});

await test("when the client leaves, the request to the provider is cancelled", async () => {
  for (const when of ["before the first event", "during the stream"]) {
    const answering = nextAnswer();
    const request = httpRequest(`${gateway}/v1/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...caller.headers },
    });
    request.on("error", () => {});
    request.end(JSON.stringify(payload));
    const upstream = await answering;
    const cancelled = once(upstream, "close");
    if (when === "during the stream") {
      startEvents(upstream).write(chunk("one"));
      const [response] = (await once(request, "response")) as [IncomingMessage];
      response.on("error", () => {});
      await once(response, "data");
    }
    const leftAt = performance.now();
    request.destroy();
    await cancelled;
    // Much sooner than the timeouts, so it was not one of them.
    assert.ok(performance.now() - leftAt < IDLE_TIMEOUT_MS / 2, when);
    assert.equal(upstream.writableFinished, false);
    await waitFor(() => lastCall()?.failure === "client_disconnected", "the log line");
  }
});

/** Sends large events as fast as the connection takes them, and counts them. */
function sendMany(count: number) {
  const event = Buffer.from(chunk("x".repeat(64 * 1024)));
  const progress = { sentBytes: 0, totalBytes: count * event.length + DONE.length };
  function* events() {
    for (let index = 0; index < count; index++) {
      progress.sentBytes += event.length;
      yield event;
    }
    yield Buffer.from(DONE);
  }
  provider.answer((response) => {
    Readable.from(events(), { objectMode: false }).pipe(startEvents(response));
  });
  return progress;
}

await test("a slow client slows the provider down instead of filling the memory", async () => {
  const progress = sendMany(2000);
  const response = await open();
  let received = 0;
  let furthestAhead = 0;
  let nextPause = 0;
  for await (const part of response) {
    received += (part as Buffer).length;
    // For the first 20 MB, a pause after every 2 MB. Each is shorter than the idle timeout.
    if (received < nextPause || received > 20 * 1024 * 1024) continue;
    nextPause += 2 * 1024 * 1024;
    await new Promise((resolve) => setTimeout(resolve, 100));
    furthestAhead = Math.max(furthestAhead, progress.sentBytes - received);
  }
  // The buffers of the operating system take a few megabytes. The total is 125.
  const megabytes = Math.round(furthestAhead / 1024 / 1024);
  assert.ok(megabytes < 30, `the provider was ${megabytes} MB ahead`);
  assert.equal(received, progress.totalBytes);
});

await test("a client that stops reading is disconnected", async () => {
  const progress = sendMany(2000);
  const response = await open();
  response.on("error", () => {});
  await once(response, "readable");
  await waitFor(async () => (await openOnGateway()) === 0, "the gateway to disconnect it");
  assert.ok(progress.sentBytes < progress.totalBytes / 2);
  response.destroy();
});

await test("many streams at once leave no connection behind", async () => {
  provider.answer(async (response, { body }) => {
    startEvents(response).write(chunk(String(body.user)));
    await new Promise((resolve) => setTimeout(resolve, 20));
    response.end(chunk("end") + DONE);
  });
  const answers = await Promise.all(Array.from({ length: 50 }, async () => text(await open())));
  for (const answer of answers) assert.ok(answer.endsWith(chunk("end") + DONE));
  await waitFor(async () => (await openOnGateway()) === 0, "the gateway's connections to close");
});

await test("the log contains no secret and no content", () => {
  const all = log.join("");
  for (const text of [secret, caller.key, "zwei", '"hi"']) assert.ok(!all.includes(text), text);
});

// Runs even after a failed test. Proves that the gateway itself holds nothing open.
await close();
provider.close();
