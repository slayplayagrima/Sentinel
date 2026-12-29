import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase } from "./helpers/database.js";
import { rejectsWith } from "./helpers/errors.js";
import {
  approvalRequest,
  createApiKey,
  createSpan,
  createTrace,
  createWorkspace,
  usageRecord,
} from "./helpers/records.js";

const { db, drop } = await createDatabase("isolation");
const mine = await createWorkspace(db, "Mine");
const theirs = await createWorkspace(db, "Theirs");
const theirKey = await createApiKey(db, theirs.id);
const theirTrace = await createTrace(db, theirs.id, theirKey.id);

for (const [name, create] of [
  ["a trace cannot use an API key", () => createTrace(db, mine.id, theirKey.id)],
  ["a span cannot join a trace", () => createSpan(db, { id: theirTrace.id, workspaceId: mine.id })],
  [
    "a usage record cannot point to a trace",
    () => db.usageRecord.create({ data: usageRecord(mine.id, theirTrace.id) }),
  ],
  [
    "an approval request cannot point to a trace",
    () => db.approvalRequest.create({ data: approvalRequest(mine.id, theirTrace.id) }),
  ],
] as const) {
  await test(`${name} of another workspace`, () => rejectsWith("foreignKey", create()));
}

await test("a row that is in use cannot move to another workspace", async () => {
  await createSpan(db, theirTrace);
  for (const move of [
    db.$executeRaw`UPDATE api_keys SET workspace_id = ${mine.id}::uuid WHERE id = ${theirKey.id}::uuid`,
    db.$executeRaw`UPDATE traces SET workspace_id = ${mine.id}::uuid, api_key_id = NULL WHERE id = ${theirTrace.id}::uuid`,
  ]) {
    await assert.rejects(move, /violates (RESTRICT setting of )?foreign key constraint/);
  }
});

await test("every table with workspace data requires a workspace", async () => {
  const rows = await db.$queryRaw<{ table: string; nullable: string }[]>`
    SELECT table_name AS table, is_nullable AS nullable FROM information_schema.columns
    WHERE table_schema = 'public' AND column_name = 'workspace_id' ORDER BY table_name`;
  assert.deepEqual(
    rows.map((row) => row.table),
    [
      ...["api_keys", "approval_requests", "budgets", "memberships", "policies"],
      ...["provider_configs", "spans", "traces", "usage_records"],
    ],
  );
  assert.ok(rows.every((row) => row.nullable === "NO"));
});

// Runs even after a failed test.
await drop();
