import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase } from "./helpers/database.js";
import { rejectsCheck, rejectsWith } from "./helpers/errors.js";
import { createTrace, createWorkspace, usageRecord } from "./helpers/records.js";

const { db, drop } = await createDatabase("accounting");
const workspace = await createWorkspace(db);

await test("one trace can have several usage records", async () => {
  const trace = await createTrace(db, workspace.id);
  await db.usageRecord.createMany({
    data: [usageRecord(workspace.id, trace.id), usageRecord(workspace.id, trace.id)],
  });
  const loaded = await db.trace.findUniqueOrThrow({
    where: { id: trace.id },
    include: { usageRecords: { include: { workspace: true } } },
  });
  assert.equal(loaded.usageRecords.length, 2);
  assert.equal(loaded.usageRecords[0]?.workspace.id, workspace.id);
});

await test("the same call cannot be counted twice in a workspace", async () => {
  const other = await createWorkspace(db);
  const data = usageRecord(workspace.id);
  await db.usageRecord.create({ data });
  await rejectsWith("unique", db.usageRecord.create({ data }));
  await db.usageRecord.create({ data: { ...data, workspaceId: other.id } });
});

await test("costs are exact", async () => {
  const { id: workspaceId } = await createWorkspace(db);
  // As floating-point numbers, 0.1 + 0.2 is 0.30000000000000004.
  for (const cost of ["0.1", "0.2", "0.0000000001", "9999999999.0000000001"]) {
    const record = await db.usageRecord.create({ data: { ...usageRecord(workspaceId), cost } });
    assert.equal(record.cost.toFixed(), cost);
  }
  const { _sum } = await db.usageRecord.aggregate({ where: { workspaceId }, _sum: { cost: true } });
  assert.equal(_sum.cost?.toFixed(), "9999999999.3000000002");
});

await test("negative usage and unknown currency formats are rejected", async () => {
  const data = usageRecord(workspace.id);
  for (const [constraint, change] of [
    ["cost", { cost: "-0.01" }],
    ["tokens", { outputTokens: -1 }],
    ["currency", { currency: "usd" }],
  ] as const) {
    await rejectsCheck(
      `usage_records_${constraint}_check`,
      db.usageRecord.create({ data: { ...data, ...change } }),
    );
  }
});

await test("a workspace has one budget per currency and period", async () => {
  const budget = {
    ...{ workspaceId: workspace.id, amount: "1234.5678", currency: "USD" },
    ...{ period: "MONTHLY" as const },
  };
  const created = await db.budget.create({ data: budget });
  assert.equal(created.amount.toFixed(), "1234.5678");
  assert.equal(created.enabled, true);
  await rejectsWith("unique", db.budget.create({ data: { ...budget, amount: "5" } }));
  await db.budget.create({ data: { ...budget, period: "DAILY" } });
  await rejectsCheck(
    "budgets_amount_check",
    db.budget.create({ data: { ...budget, period: "WEEKLY", amount: "0" } }),
  );
});

// Runs even after a failed test.
await drop();
