import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import net from "node:net";
import { test } from "node:test";
import { closeHttpServer } from "../src/shutdown.js";

async function startServer() {
  const server = createServer((_request, response) => {
    setTimeout(() => response.end("done"), 500);
  }).listen(0, "127.0.0.1");
  await once(server, "listening");

  const { port } = server.address() as net.AddressInfo;
  const close = async () => {
    const startedAt = performance.now();
    await closeHttpServer(server, () => new Promise((resolve) => server.close(resolve)));
    return performance.now() - startedAt;
  };
  return { server, port, close };
}

await test("a request in progress finishes and its keep-alive connection is closed", async () => {
  const { server, port, close } = await startServer();
  const received = once(server, "request");
  const response = fetch(`http://127.0.0.1:${port}`).then((result) => result.text());
  await received;

  const elapsed = await close();
  assert.equal(await response, "done");
  assert.ok(elapsed > 400 && elapsed < 1500, `took ${Math.round(elapsed)} ms`);
});

for (const [situation, data] of [
  ["sent nothing", ""],
  ["sent half a request", "GET / HTTP/1.1\r\nHost: test\r\n"],
] as const) {
  await test(`a connection that ${situation} is closed after 5 seconds`, async () => {
    const { server, port, close } = await startServer();
    const accepted = once(server, "connection");
    const socket = net.connect(port, "127.0.0.1");
    socket.on("error", () => {});
    if (data) socket.write(data);
    await accepted;

    const elapsed = await close();
    socket.destroy();
    assert.ok(elapsed > 4900 && elapsed < 6000, `took ${Math.round(elapsed)} ms`);
  });
}
