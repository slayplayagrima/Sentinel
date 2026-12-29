import assert from "node:assert/strict";
import { test } from "node:test";
import { createDatabase } from "./helpers/database.js";
import { rejectsCheck, rejectsWith } from "./helpers/errors.js";
import { createUser, createWorkspace } from "./helpers/records.js";

const { db, drop } = await createDatabase("identity");

await test("a user can belong to several workspaces with different roles", async () => {
  const [first, second] = [await createWorkspace(db, "First"), await createWorkspace(db, "Second")];
  const user = await db.user.create({
    data: {
      email: "ana@example.com",
      displayName: "Ana",
      memberships: {
        create: [{ workspaceId: first.id, role: "OWNER" }, { workspaceId: second.id }],
      },
    },
    include: { memberships: { include: { workspace: true }, orderBy: { workspaceId: "asc" } } },
  });
  assert.deepEqual(
    user.memberships.map(({ workspace, role }) => [workspace.name, role]),
    [
      ["First", "OWNER"],
      ["Second", "MEMBER"],
    ],
  );

  const workspace = await db.workspace.findUniqueOrThrow({
    where: { id: first.id },
    include: { memberships: { include: { user: true } } },
  });
  assert.equal(workspace.memberships[0]?.user.email, "ana@example.com");
});

await test("a user can join a workspace only once", async () => {
  const [workspace, user] = [await createWorkspace(db), await createUser(db)];
  const ids = { workspaceId: workspace.id, userId: user.id };
  await db.membership.create({ data: { ...ids, role: "MEMBER" } });
  await rejectsWith("unique", db.membership.create({ data: { ...ids, role: "ADMIN" } }));
});

await test("an email is unique and stored in one form only", async () => {
  await db.user.create({ data: { email: "sam@example.com" } });
  await rejectsWith("unique", db.user.create({ data: { email: "sam@example.com" } }));
  for (const email of ["Sam@Example.com", " sam@example.com", ""]) {
    await rejectsCheck("users_email_check", db.user.create({ data: { email } }));
  }
});

// Runs even after a failed test.
await drop();
