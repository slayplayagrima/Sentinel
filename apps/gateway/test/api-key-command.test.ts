import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { test } from "node:test";
import { promisify } from "node:util";
import { verifyApiKey } from "../src/auth/api-keys.js";
import { createDatabase } from "./helpers/database.js";

const { db, url, drop } = await createDatabase("command");
const run = (...args: string[]) =>
  promisify(execFile)(process.execPath, ["--import", "tsx", "scripts/api-key.ts", ...args], {
    env: { ...process.env, DATABASE_URL: url },
  });

await test("the command creates a workspace with a working key and revokes it", async () => {
  const { stdout } = await run("create", "--name", "CI", "--new-workspace", "Demo");
  const key = /API key: +(\S+)/.exec(stdout)![1]!;
  const created = await verifyApiKey(db, key);
  assert.ok(created.ok);

  const { workspaceId, id } = created.apiKey;
  const revoked = await run("revoke", "--workspace", workspaceId, "--id", id);
  assert.ok(!revoked.stdout.includes(key));
  assert.equal((await verifyApiKey(db, key)).ok, false);
});

await test("the command rejects incomplete input and creates nothing", async () => {
  const before = await db.workspace.count();
  const days = ["--expires-in-days", "0"];
  for (const [args, message] of [
    [["create", "--new-workspace", "Demo"], /Usage/],
    [["create", "--name", "CI"], /Usage/],
    [["create", "--name", "CI", "--new-workspace", "Demo", ...days], /must be a number above 0/],
  ] as const) {
    await assert.rejects(run(...args), { code: 1, stderr: message });
  }
  assert.equal(await db.workspace.count(), before);
});

// Runs even after a failed test.
await drop();
