import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase } from "./helpers/database.js";
import { rejectsCheck } from "./helpers/errors.js";
import { approvalRequest, createTrace, createUser, createWorkspace } from "./helpers/records.js";

const { db, drop } = await createDatabase("approvals");
const workspace = await createWorkspace(db);

await test("a request links to its workspace, its trace and the person who decided", async () => {
  const [trace, user] = [await createTrace(db, workspace.id), await createUser(db)];
  const { id, status } = await db.approvalRequest.create({
    data: approvalRequest(workspace.id, trace.id),
  });
  assert.equal(status, "PENDING");

  const decided = await db.approvalRequest.update({
    where: { id },
    data: { status: "APPROVED", decidedAt: new Date(), decidedById: user.id },
    include: { workspace: true, trace: true, decidedBy: true },
  });
  assert.equal(decided.workspace.id, workspace.id);
  assert.equal(decided.trace?.id, trace.id);
  assert.equal(decided.decidedBy?.id, user.id);
  assert.deepEqual(decided.payload, { recipients: 3 });
});

await test("a trace and a deciding person are optional", async () => {
  await db.approvalRequest.create({
    data: { ...approvalRequest(workspace.id), status: "REJECTED", decidedAt: new Date() },
  });
  await db.approvalRequest.create({
    data: { ...approvalRequest(workspace.id), status: "EXPIRED" },
  });
});

await test("the status and the decision fields must agree", async () => {
  const user = await createUser(db);
  const data = approvalRequest(workspace.id);
  for (const change of [
    { status: "APPROVED" as const },
    { status: "PENDING" as const, decidedAt: new Date() },
  ]) {
    await rejectsCheck(
      "approval_requests_decided_at_check",
      db.approvalRequest.create({ data: { ...data, ...change } }),
    );
  }
  await rejectsCheck(
    "approval_requests_decided_by_id_check",
    db.approvalRequest.create({ data: { ...data, decidedById: user.id } }),
  );
});

// Runs even after a failed test.
await drop();
