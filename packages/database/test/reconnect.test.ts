import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";

// A name of our own, so that the test finds and closes only its own connections.
const name = `sentinel-test-${process.pid}`;
const url = new URL(process.env.DATABASE_URL ?? "");
url.searchParams.set("application_name", name);
process.env.DATABASE_URL = url.href;
process.env.DATABASE_POOL_MAX = "4";
const { prisma } = await import("../src/index.js");

/** Runs more queries at once than the pool has connections. */
async function useWholePool(): Promise<number[]> {
  const queries = Array.from(
    { length: 12 },
    () => prisma.$queryRaw<{ pid: number }[]>`SELECT pg_backend_pid() AS pid, pg_sleep(0.05)::text`,
  );
  const rows = (await Promise.all(queries)).flat();
  return [...new Set(rows.map((row) => row.pid))].sort((a, b) => a - b);
}

async function countConnections(): Promise<number> {
  const [row] = await prisma.$queryRaw<{ count: number }[]>`
    SELECT count(*)::int AS count FROM pg_stat_activity WHERE application_name = ${name}`;
  return row?.count ?? 0;
}

await test("the client replaces connections that PostgreSQL closed", async () => {
  const before = await useWholePool();
  assert.equal(before.length, 4);

  // PostgreSQL closes connections in the same way when it restarts. The query
  // also closes the connection that it runs on, so it fails itself.
  await assert.rejects(
    prisma.$queryRaw`
      SELECT pg_terminate_backend(pid) FROM pg_stat_activity
      WHERE application_name = ${name} ORDER BY pid = pg_backend_pid()`,
  );
  await delay(200);

  const after = await useWholePool();
  assert.equal(after.length, 4);
  assert.ok(!after.some((pid) => before.includes(pid)));
  assert.equal(await countConnections(), 4);
});

await prisma.$disconnect();
