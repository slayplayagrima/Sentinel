import assert from "node:assert/strict";
import { test } from "node:test";
import { randomUUID } from "node:crypto";
import { createDatabase } from "./helpers/database.js";
import { rejectsCheck, rejectsWith } from "./helpers/errors.js";
import { createApiKey, createSpan, createTrace, createWorkspace } from "./helpers/records.js";

const { db, drop } = await createDatabase("observability");
const workspace = await createWorkspace(db);

await test("a trace links to its workspace and API key", async () => {
  const apiKey = await createApiKey(db, workspace.id);
  const { id } = await createTrace(db, workspace.id, apiKey.id);
  const trace = await db.trace.findUniqueOrThrow({
    where: { id },
    include: { workspace: true, apiKey: true },
  });
  assert.equal(trace.workspace.id, workspace.id);
  assert.equal(trace.apiKey?.id, apiKey.id);
  assert.equal(trace.status, "RUNNING");
});

await test("a request ID is unique within its workspace", async () => {
  const other = await createWorkspace(db);
  const requestId = randomUUID();
  await db.trace.create({ data: { workspaceId: workspace.id, requestId } });
  await rejectsWith("unique", db.trace.create({ data: { workspaceId: workspace.id, requestId } }));
  await db.trace.create({ data: { workspaceId: other.id, requestId } });
});

await test("one query returns all spans of a trace, which form a tree", async () => {
  const trace = await createTrace(db, workspace.id);
  const root = await createSpan(db, trace);
  const child = await createSpan(db, trace, root.id);
  const grandchild = await createSpan(db, trace, child.id);
  const secondChild = await createSpan(db, trace, root.id);
  await createSpan(db, await createTrace(db, workspace.id));

  const spans = await db.span.findMany({
    where: { workspaceId: workspace.id, traceId: trace.id },
    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
  });
  assert.equal(spans.length, 4);
  const childrenOf = (id: string | null) =>
    spans.filter((span) => span.parentSpanId === id).map((span) => span.id);
  assert.deepEqual(childrenOf(null), [root.id]);
  assert.deepEqual(childrenOf(root.id), [child.id, secondChild.id]);
  assert.deepEqual(childrenOf(child.id), [grandchild.id]);

  const loaded = await db.span.findUniqueOrThrow({
    where: { id: child.id },
    include: { parentSpan: true, childSpans: true },
  });
  assert.equal(loaded.parentSpan?.id, root.id);
  assert.deepEqual(
    loaded.childSpans.map((span) => span.id),
    [grandchild.id],
  );
});

await test("a parent span must be another span of the same trace", async () => {
  const [trace, otherTrace] = [
    await createTrace(db, workspace.id),
    await createTrace(db, workspace.id),
  ];
  const span = await createSpan(db, trace);
  await rejectsWith("foreignKey", createSpan(db, otherTrace, span.id));
  await rejectsWith("foreignKey", createSpan(db, trace, randomUUID()));
  await rejectsCheck(
    "spans_parent_span_id_check",
    db.span.update({ where: { id: span.id }, data: { parentSpanId: span.id } }),
  );
});

await test("only a running trace or span has no end time", async () => {
  const trace = await createTrace(db, workspace.id);
  const span = await createSpan(db, trace);
  const where = { id: trace.id };
  await rejectsCheck(
    "traces_status_check",
    db.trace.update({ where, data: { status: "SUCCEEDED" } }),
  );
  await rejectsCheck(
    "spans_status_check",
    db.span.update({ where: { id: span.id }, data: { endedAt: new Date() } }),
  );
  const past = new Date(trace.startedAt.getTime() - 1000);
  await rejectsCheck(
    "traces_ended_at_check",
    db.trace.update({ where, data: { status: "FAILED", endedAt: past } }),
  );
  await db.trace.update({
    where,
    data: { status: "FAILED", endedAt: new Date(), latencyMs: 12, errorCode: "timeout" },
  });
});

// Runs even after a failed test.
await drop();
