import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { notFound } from "../src/errors.js";
import { createGateway } from "./helpers/gateway.js";

const { app, db, createCaller, close } = await createGateway("isolation");

// Example routes for this test only. They follow the pattern that every later
// route must follow: each query contains the workspaceId from request.auth.
interface ById {
  Params: { id: string };
}
const traceFields = { id: true, workspaceId: true, model: true } as const;

app.get("/test/traces", (request) => {
  const { workspaceId } = request.auth;
  return db.trace.findMany({ where: { workspaceId }, select: traceFields });
});
app.get<ById>("/test/traces/:id", async (request) => {
  const { workspaceId } = request.auth;
  const where = { id: request.params.id, workspaceId };
  const trace = await db.trace.findUnique({ where, select: traceFields });
  if (!trace) throw notFound();
  return trace;
});
app.post<{ Body: { model: string } }>("/test/traces", (request) => {
  const { workspaceId } = request.auth;
  const data = { workspaceId, requestId: randomUUID(), model: request.body.model };
  return db.trace.create({ data, select: traceFields });
});
app.patch<ById & { Body: { model: string } }>("/test/traces/:id", async (request) => {
  const { workspaceId } = request.auth;
  const where = { id: request.params.id, workspaceId };
  const { count } = await db.trace.updateMany({ where, data: { model: request.body.model } });
  if (count === 0) throw notFound();
  return { updated: true };
});
app.delete<ById>("/test/traces/:id", async (request) => {
  const { workspaceId } = request.auth;
  const { count } = await db.trace.deleteMany({ where: { id: request.params.id, workspaceId } });
  if (count === 0) throw notFound();
  return { deleted: true };
});
// Creates a row that points to another row, whose ID comes from the caller.
app.post<ById>("/test/traces/:id/approvals", async (request) => {
  const { workspaceId } = request.auth;
  const where = { id: request.params.id, workspaceId };
  const trace = await db.trace.findUnique({ where, select: { id: true } });
  if (!trace) throw notFound();
  const data = { workspaceId, traceId: trace.id, action: "send_email", payload: {} };
  return db.approvalRequest.create({ data, select: { id: true, workspaceId: true } });
});

const [a, b] = [await createCaller("A"), await createCaller("B")];
const createTrace = (workspaceId: string, model: string) =>
  db.trace.create({ data: { workspaceId, requestId: randomUUID(), model }, select: traceFields });
const traceA = await createTrace(a.workspace.id, "model-a");
const traceB = await createTrace(b.workspace.id, "model-b");
const readB = () => db.trace.findMany({ where: { workspaceId: b.workspace.id } });
const beforeB = await readB();

await test("each key reaches only the resources of its own workspace", async () => {
  for (const [caller, trace] of [
    [a, traceA],
    [b, traceB],
  ] as const) {
    const { headers } = caller;
    assert.deepEqual((await app.inject({ url: "/test/traces", headers })).json(), [trace]);
    const one = await app.inject({ url: `/test/traces/${trace.id}`, headers });
    assert.deepEqual(one.json(), trace);
    const me = await app.inject({ url: "/v1/me", headers });
    assert.equal(me.json<typeof caller>().workspace.id, caller.workspace.id);
  }
});

await test("a resource of another workspace looks like one that does not exist", async () => {
  const requests = [
    { method: "GET", path: "" },
    { method: "PATCH", path: "", payload: { model: "changed" } },
    { method: "DELETE", path: "" },
    { method: "POST", path: "/approvals", payload: {} },
  ] as const;
  for (const { path, ...request } of requests) {
    const send = (id: string) =>
      app.inject({ ...request, url: `/test/traces/${id}${path}`, headers: a.headers });
    const [foreign, missing] = [await send(traceB.id), await send(randomUUID())];
    assert.equal(foreign.statusCode, 404, request.method);
    assert.equal(foreign.body, missing.body);
    assert.equal(missing.statusCode, 404);
    assert.ok(!foreign.body.includes(b.workspace.id));
  }
  assert.deepEqual(await readB(), beforeB);
  assert.equal(await db.approvalRequest.count(), 0);
});

await test("a workspace ID from the caller changes nothing", async () => {
  const id = b.workspace.id;
  const headers = { ...a.headers, "x-workspace-id": id, "workspace-id": id };

  const list = await app.inject({ url: `/test/traces?workspaceId=${id}`, headers });
  assert.deepEqual(list.json(), [traceA]);
  const me = await app.inject({ url: `/v1/me?workspaceId=${id}&workspace_id=${id}`, headers });
  assert.equal(me.json<typeof a>().workspace.id, a.workspace.id);

  const payload = { model: "new", workspaceId: id, auth: { workspaceId: id } };
  const created = await app.inject({ method: "POST", url: "/test/traces", headers, payload });
  assert.equal(created.json<typeof traceA>().workspaceId, a.workspace.id);
  assert.deepEqual(await readB(), beforeB);
});

await test("parallel requests do not mix up their workspaces", async () => {
  const callers = Array.from({ length: 40 }, (_, index) => (index % 2 ? a : b));
  const responses = await Promise.all(
    callers.map(({ headers }) => app.inject({ url: "/v1/me", headers })),
  );
  assert.deepEqual(
    responses.map((response) => response.json<typeof a>().workspace.id),
    callers.map((caller) => caller.workspace.id),
  );
});

await test("a workspace can change its own resources", async () => {
  const { headers } = a;
  const url = `/test/traces/${traceA.id}`;
  const approval = await app.inject({ method: "POST", url: `${url}/approvals`, headers });
  assert.equal(approval.json<{ workspaceId: string }>().workspaceId, a.workspace.id);
  const patched = await app.inject({ method: "PATCH", url, headers, payload: { model: "mine" } });
  assert.equal(patched.statusCode, 200);
  assert.equal((await db.trace.findUniqueOrThrow({ where: { id: traceA.id } })).model, "mine");
});

// Runs even after a failed test.
await close();
