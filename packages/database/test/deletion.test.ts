import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase } from "./helpers/database.js";
import { rejectsWith } from "./helpers/errors.js";
import {
  approvalRequest,
  createApiKey,
  createSpan,
  createTrace,
  createUser,
  createWorkspace,
  providerConfig,
  usageRecord,
} from "./helpers/records.js";

const { db, drop } = await createDatabase("deletion");

/** A workspace with one row of every kind of setting. */
async function createConfiguredWorkspace() {
  const [workspace, user] = [await createWorkspace(db), await createUser(db)];
  const workspaceId = workspace.id;
  await db.membership.create({ data: { workspaceId, userId: user.id } });
  await createApiKey(db, workspaceId);
  await db.providerConfig.create({ data: providerConfig(workspaceId) });
  await db.policy.create({ data: { workspaceId, name: "Rule", type: "rule", config: {} } });
  await db.budget.create({ data: { workspaceId, amount: 5, currency: "USD", period: "DAILY" } });
  return { workspaceId, user };
}

const countSettings = async (workspaceId: string) => {
  const where = { where: { workspaceId } };
  return Promise.all([
    db.membership.count(where),
    db.apiKey.count(where),
    db.providerConfig.count(where),
    db.policy.count(where),
    db.budget.count(where),
  ]);
};

await test("deleting a workspace without history removes its settings but not its users", async () => {
  const { workspaceId, user } = await createConfiguredWorkspace();
  const { workspaceId: otherId } = await createConfiguredWorkspace();
  await db.workspace.delete({ where: { id: workspaceId } });
  assert.deepEqual(await countSettings(workspaceId), [0, 0, 0, 0, 0]);
  assert.deepEqual(await countSettings(otherId), [1, 1, 1, 1, 1]);
  assert.ok(await db.user.findUnique({ where: { id: user.id } }));
});

for (const [history, create] of [
  ["a trace", (workspaceId: string) => createTrace(db, workspaceId)],
  [
    "a usage record",
    (workspaceId: string) => db.usageRecord.create({ data: usageRecord(workspaceId) }),
  ],
  [
    "an approval request",
    (workspaceId: string) => db.approvalRequest.create({ data: approvalRequest(workspaceId) }),
  ],
] as const) {
  await test(`a workspace with ${history} cannot be deleted and loses nothing`, async () => {
    const { workspaceId } = await createConfiguredWorkspace();
    await create(workspaceId);
    await rejectsWith("foreignKey", db.workspace.delete({ where: { id: workspaceId } }));
    assert.deepEqual(await countSettings(workspaceId), [1, 1, 1, 1, 1]);
  });
}

await test("an API key that has traces can be revoked but not deleted", async () => {
  const { id: workspaceId } = await createWorkspace(db);
  const [used, unused] = [await createApiKey(db, workspaceId), await createApiKey(db, workspaceId)];
  await createTrace(db, workspaceId, used.id);
  await rejectsWith("foreignKey", db.apiKey.delete({ where: { id: used.id } }));
  await db.apiKey.update({ where: { id: used.id }, data: { revokedAt: new Date() } });
  await db.apiKey.delete({ where: { id: unused.id } });
});

await test("deleting a trace removes its whole span tree", async () => {
  const trace = await createTrace(db, (await createWorkspace(db)).id);
  const root = await createSpan(db, trace);
  await createSpan(db, trace, (await createSpan(db, trace, root.id)).id);
  await rejectsWith("foreignKey", db.span.delete({ where: { id: root.id } }));
  await db.trace.delete({ where: { id: trace.id } });
  assert.equal(await db.span.count({ where: { traceId: trace.id } }), 0);
});

await test("a trace with a usage record or approval request cannot be deleted", async () => {
  const { id: workspaceId } = await createWorkspace(db);
  const [billed, approved] = [
    await createTrace(db, workspaceId),
    await createTrace(db, workspaceId),
  ];
  const usage = await db.usageRecord.create({ data: usageRecord(workspaceId, billed.id) });
  await db.approvalRequest.create({ data: approvalRequest(workspaceId, approved.id) });
  await rejectsWith("foreignKey", db.trace.delete({ where: { id: billed.id } }));
  await rejectsWith("foreignKey", db.trace.delete({ where: { id: approved.id } }));

  // Old traces can still be cleaned up: the usage record is complete without its trace.
  await db.$transaction([
    db.usageRecord.update({ where: { id: usage.id }, data: { traceId: null } }),
    db.trace.delete({ where: { id: billed.id } }),
  ]);
  const kept = await db.usageRecord.findUniqueOrThrow({ where: { id: usage.id } });
  assert.equal(kept.model, usage.model);
});

await test("deleting a user removes memberships, unless the user decided a request", async () => {
  const { workspaceId, user } = await createConfiguredWorkspace();
  const decider = await createUser(db);
  await db.membership.create({ data: { workspaceId, userId: decider.id } });
  await db.approvalRequest.create({
    data: {
      ...approvalRequest(workspaceId),
      ...{ status: "APPROVED", decidedAt: new Date(), decidedById: decider.id },
    },
  });
  await db.user.delete({ where: { id: user.id } });
  await rejectsWith("foreignKey", db.user.delete({ where: { id: decider.id } }));
  const memberships = await db.membership.findMany({ where: { workspaceId } });
  assert.deepEqual(
    memberships.map((membership) => membership.userId),
    [decider.id],
  );
});

// Runs even after a failed test.
await drop();
