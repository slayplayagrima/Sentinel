import assert from "node:assert/strict";
import { test } from "node:test";
import { randomBytes } from "node:crypto";
import { createDatabase } from "./helpers/database.js";
import { rejectsCheck, rejectsWith } from "./helpers/errors.js";
import { createWorkspace, providerConfig } from "./helpers/records.js";

const { db, drop } = await createDatabase("settings");
const workspace = await createWorkspace(db, "Main");
const other = await createWorkspace(db, "Other");

await test("an API key hash is unique across all workspaces", async () => {
  const key = { name: "CI", keyPrefix: "example-ab12", keyHash: randomBytes(32) };
  const created = await db.apiKey.create({ data: { ...key, workspaceId: workspace.id } });
  assert.equal(created.revokedAt, null);
  await rejectsWith("unique", db.apiKey.create({ data: { ...key, workspaceId: other.id } }));

  const found = await db.apiKey.findUniqueOrThrow({
    where: { keyHash: key.keyHash },
    include: { workspace: true },
  });
  assert.equal(found.workspace.name, "Main");
});

await test("an API key that is not hashed is rejected", async () => {
  const rawKey = "not-a-real-key-but-too-long-to-be-a-hash";
  const data = {
    workspaceId: workspace.id,
    name: "CI",
    keyPrefix: "example",
    keyHash: randomBytes(32),
  };
  await rejectsCheck(
    "api_keys_key_hash_check",
    db.apiKey.create({ data: { ...data, keyHash: Buffer.from(rawKey) } }),
  );
  await rejectsCheck(
    "api_keys_key_prefix_check",
    db.apiKey.create({ data: { ...data, keyPrefix: rawKey } }),
  );
});

await test("a provider config belongs to a workspace and keeps its encrypted bytes", async () => {
  const data = providerConfig(workspace.id);
  await db.providerConfig.create({ data });
  const { providerConfigs } = await db.workspace.findUniqueOrThrow({
    where: { id: workspace.id },
    include: { providerConfigs: true },
  });
  assert.equal(providerConfigs.length, 1);
  assert.deepEqual(Buffer.from(providerConfigs[0]!.encryptedCredential), data.encryptedCredential);
  assert.deepEqual(Buffer.from(providerConfigs[0]!.credentialNonce), data.credentialNonce);

  await rejectsWith("unique", db.providerConfig.create({ data }));
  await db.providerConfig.create({ data: { ...data, name: "Staging" } });
  await db.providerConfig.create({ data: { ...data, workspaceId: other.id } });
});

await test("a provider config without complete encryption data is rejected", async () => {
  const data = { ...providerConfig(workspace.id), name: "Incomplete" };
  const empty = Buffer.alloc(0);
  for (const [constraint, change] of [
    ["encrypted_credential", { encryptedCredential: empty }],
    ["credential_nonce", { credentialNonce: empty }],
    ["credential_auth_tag", { credentialAuthTag: empty }],
    ["encryption_key_version", { encryptionKeyVersion: 0 }],
    ["provider", { provider: "OpenAI" }],
  ] as const) {
    await rejectsCheck(
      `provider_configs_${constraint}_check`,
      db.providerConfig.create({ data: { ...data, ...change } }),
    );
  }
});

await test("policies are read in order of priority and hold a JSON object", async () => {
  const policy = (name: string, priority: number, enabled = true) => ({
    ...{ workspaceId: workspace.id, name, priority, enabled },
    ...{ type: "model_allowlist", config: { models: ["test-model"] } },
  });
  await db.policy.createMany({
    data: [policy("Second", 20), policy("Off", 5, false), policy("First", 10)],
  });
  const policies = await db.policy.findMany({
    where: { workspaceId: workspace.id, enabled: true },
    orderBy: { priority: "asc" },
  });
  assert.deepEqual(
    policies.map(({ name, config }) => [name, config]),
    [
      ["First", { models: ["test-model"] }],
      ["Second", { models: ["test-model"] }],
    ],
  );
  await rejectsWith("unique", db.policy.create({ data: policy("First", 1) }));
  await rejectsCheck(
    "policies_config_check",
    db.policy.create({ data: { ...policy("List", 1), config: ["test-model"] } }),
  );
});

// Runs even after a failed test.
await drop();
