import assert from "node:assert/strict";
import net from "node:net";
import { test } from "node:test";

await test("connecting fails after 5 seconds when PostgreSQL never answers", async () => {
  // Accepts the connection and then stays silent, like a frozen server.
  const sockets: net.Socket[] = [];
  const silent = net.createServer((socket) => sockets.push(socket));
  await new Promise<void>((resolve) => silent.listen(0, "127.0.0.1", resolve));
  const { port } = silent.address() as net.AddressInfo;

  process.env.DATABASE_URL = `postgresql://user:password@127.0.0.1:${port}/test`;
  const { prisma } = await import("../src/index.js");

  const startedAt = performance.now();
  await assert.rejects(prisma.$queryRaw`SELECT 1`);
  const elapsed = performance.now() - startedAt;

  await prisma.$disconnect();
  for (const socket of sockets) socket.destroy();
  silent.close();
  assert.ok(elapsed > 4900 && elapsed < 6000, `took ${Math.round(elapsed)} ms`);
});
