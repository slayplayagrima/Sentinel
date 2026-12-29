import assert from "node:assert/strict";
import { test } from "node:test";

process.env.DATABASE_STATEMENT_TIMEOUT_MS = "1000";
const { prisma } = await import("../src/index.js");

await test("PostgreSQL cancels a query that exceeds the timeout", async () => {
  const startedAt = performance.now();
  await assert.rejects(
    prisma.$queryRaw`SELECT pg_sleep(10)::text`,
    /canceling statement due to statement timeout/,
  );
  const elapsed = performance.now() - startedAt;
  assert.ok(elapsed > 900 && elapsed < 2000, `took ${Math.round(elapsed)} ms`);
});

await test("the client still works after a timeout", async () => {
  assert.deepEqual(await prisma.$queryRaw`SELECT 1 AS value`, [{ value: 1 }]);
  await prisma.$disconnect();
});
