import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { createCredentialCipher } from "../src/providers/credential-cipher.js";
import { loadCredential } from "../src/providers/provider-configs.js";
import { createDatabase } from "./helpers/database.js";
import { newEncryptionKey } from "./helpers/encryption-key.js";

const { db, url, drop } = await createDatabase("provider_command");
const encryptionKey = newEncryptionKey();
const cipher = createCredentialCipher(encryptionKey);
const { id: workspaceId } = await db.workspace.create({ data: { name: "Demo" } });
const config = { workspaceId, provider: "openai" };
const target = ["--workspace", workspaceId];

async function run(args: string[], input = "", environment: NodeJS.ProcessEnv = {}) {
  const child = spawn(process.execPath, ["--import", "tsx", "scripts/provider.ts", ...args], {
    env: {
      ...process.env,
      ...{ DATABASE_URL: url, CREDENTIAL_ENCRYPTION_KEYS: encryptionKey, ...environment },
    },
  });
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  child.stderr.on("data", (chunk) => (output += String(chunk)));
  // The command may stop before it reads its input.
  child.stdin.on("error", () => {});
  child.stdin.end(input);
  const [code] = (await once(child, "close")) as [number | null];
  return { code, output };
}

await test("the command stores, replaces and removes a credential without showing it", async () => {
  for (const credential of [`test-first-${randomUUID()}`, `test-second-${randomUUID()}`]) {
    const { code, output } = await run(["set", ...target], `${credential}\n`);
    assert.equal(code, 0, output);
    assert.equal(output, `Saved the OpenAI API key of Demo (${workspaceId}), encrypted.\n`);
    assert.equal(await loadCredential(db, cipher, config), credential);
  }
  assert.equal(await db.providerConfig.count(), 1);

  assert.equal((await run(["remove", ...target])).code, 0);
  assert.equal(await loadCredential(db, cipher, config), null);
  assert.match((await run(["remove", ...target])).output, /has no OpenAI API key/);
});

await test("the command refuses anything unclear, stores nothing and repeats no secret", async () => {
  const secret = `test-secret-${randomUUID()}`;
  const noKey = { CREDENTIAL_ENCRYPTION_KEYS: "" };
  for (const [args, message, environment] of [
    [["set"], /Usage/],
    [["set", ...target, secret], /Usage/],
    [["set", ...target, "--key", secret], /Unknown option '--key'/],
    [["set", ...target, `--key=${secret}`], /Unknown option '--key'/],
    [["set", "--workspace", secret], /must be the ID of a workspace/],
    [["set", "--workspace", randomUUID()], /no workspace with this ID/],
    [["set", ...target], /CREDENTIAL_ENCRYPTION_KEYS is not set/, noKey],
  ] as [string[], RegExp, NodeJS.ProcessEnv?][]) {
    const { code, output } = await run(args, secret, environment);
    assert.equal(code, 1, output);
    assert.match(output, message);
    assert.ok(!output.includes(secret), output);
  }
  const twoLines = await run(["set", ...target], `${secret}\n${secret}\n`);
  assert.match(twoLines.output, /^This is not an API key/);
  assert.equal(await db.providerConfig.count(), 0);
});

// Runs even after a failed test.
await drop();
