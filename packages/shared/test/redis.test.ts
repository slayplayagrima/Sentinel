import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";

// A small proxy in front of the real Redis. It can go down, freeze or hold back
// replies without touching the Redis container.
const redisUrl = new URL(process.env.REDIS_URL ?? "redis://127.0.0.1:6379");
const target = { host: redisUrl.hostname, port: Number(redisUrl.port || 6379) };
const sockets = new Set<net.Socket>();
let fromRedis: net.Socket | undefined;

const proxy = net.createServer((client) => {
  const server = net.connect(target);
  fromRedis = server;
  for (const socket of [client, server]) {
    sockets.add(socket);
    socket.on("error", () => {});
    socket.on("close", () => {
      client.destroy();
      server.destroy();
      sockets.delete(socket);
    });
  }
  client.pipe(server).pipe(client);
});

async function start(port: number): Promise<number> {
  await new Promise<void>((resolve) => proxy.listen(port, "127.0.0.1", resolve));
  return (proxy.address() as net.AddressInfo).port;
}

async function stop(): Promise<void> {
  const closed = new Promise((resolve) => proxy.close(resolve));
  for (const socket of sockets) socket.destroy();
  await closed;
}

const port = await start(0);
await stop();

redisUrl.hostname = "127.0.0.1";
redisUrl.port = String(port);
process.env.REDIS_URL = redisUrl.href;
const { closeRedis, connectRedis, redis } = await import("../src/redis.js");

async function rejectsAfter(run: () => Promise<unknown>, message: RegExp, expectedMs: number) {
  const startedAt = performance.now();
  await assert.rejects(run, message);
  const elapsed = performance.now() - startedAt;
  assert.ok(
    elapsed > expectedMs - 100 && elapsed < expectedMs + 1000,
    `expected about ${expectedMs} ms, took ${Math.round(elapsed)} ms`,
  );
}

await test("connecting fails within 10 seconds while Redis is down", async () => {
  await rejectsAfter(connectRedis, /did not connect within 10000 ms/, 10_000);
});

await test("the client connects by itself once Redis is up", async () => {
  await start(port);
  await connectRedis();
  assert.equal(await redis.ping(), "PONG");
});

await test("a command fails after 5 seconds while Redis is down, then works again", async () => {
  const disconnected = new Promise((resolve) => redis.once("reconnecting", resolve));
  await stop();
  await disconnected;
  await rejectsAfter(() => redis.ping(), /timed out after 5000ms waiting to be sent/, 5000);
  await start(port);
  assert.equal(await redis.ping(), "PONG");
});

await test("a late reply is dropped and the next commands get their own replies", async () => {
  const key = `sentinel:test:late-reply:${process.pid}`;
  const connectionId = await redis.clientId();

  // The command reaches Redis and runs. Only the reply is held back.
  fromRedis?.pause();
  await rejectsAfter(
    () => redis.incrBy(key, 42),
    /timed out after 5000ms waiting for a reply/,
    5000,
  );

  // Sent before the late reply arrives, so both replies come back together.
  const next = Promise.all([redis.echo("next"), redis.get(key)]);
  fromRedis?.resume();

  // "42" also shows that the write happened although the caller saw a timeout.
  assert.deepEqual(await next, ["next", "42"]);
  assert.equal(await redis.clientId(), connectionId);
  await redis.del(key);
});

await test("a command fails after 5 seconds while Redis is frozen", async () => {
  for (const socket of sockets) socket.pause();
  await rejectsAfter(() => redis.ping(), /timed out after 5000ms waiting for a reply/, 5000);
});

await test("closing takes at most 2 seconds while Redis is frozen", async () => {
  const startedAt = performance.now();
  await closeRedis();
  const elapsed = performance.now() - startedAt;
  assert.ok(elapsed > 1900 && elapsed < 3000, `took ${Math.round(elapsed)} ms`);
  assert.equal(redis.isOpen, false);
});

// Runs even after a failed test. An open proxy would keep this process alive.
await closeRedis();
await stop();
