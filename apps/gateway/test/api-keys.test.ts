import assert from "node:assert/strict";
import { test } from "node:test";
import {
  createApiKey,
  recordKeyUse,
  revokeApiKey,
  type Verification,
  verifyApiKey,
} from "../src/auth/api-keys.js";
import { generateKey, hashKey } from "../src/auth/key-format.js";
import { createDatabase } from "./helpers/database.js";

const { db, drop } = await createDatabase("api_keys");
const workspace = await db.workspace.create({ data: { name: "Main" } });
const other = await db.workspace.create({ data: { name: "Other" } });
const create = (expiresAt?: Date) =>
  createApiKey(db, { workspaceId: workspace.id, name: "CI", expiresAt });
const reason = (result: Verification) => (result.ok ? "accepted" : result.reason);

await test("only the hash of a new key is stored", async () => {
  const { key, apiKey } = await create();
  const [row] = await db.$queryRaw<{ text: string; hash: Uint8Array }[]>`
    SELECT row_to_json(api_keys)::text AS text, key_hash AS hash
    FROM api_keys WHERE id = ${apiKey.id}::uuid`;
  assert.deepEqual(Buffer.from(row!.hash), hashKey(key));
  assert.ok(row!.text.includes(apiKey.keyPrefix));
  assert.ok(!row!.text.includes(key.slice(apiKey.keyPrefix.length)));
});

await test("the complete key is returned once and the hash never", async () => {
  const { key, apiKey } = await create();
  const revoked = await revokeApiKey(db, { workspaceId: workspace.id, id: apiKey.id });
  for (const value of [apiKey, revoked]) {
    const text = JSON.stringify(value);
    assert.ok(!text.includes(key));
    assert.ok(!("keyHash" in value!));
  }
});

await test("a correct key is accepted and leads to its workspace", async () => {
  const { key, apiKey } = await create(new Date(Date.now() + 60_000));
  assert.deepEqual(await verifyApiKey(db, key), {
    ok: true,
    apiKey: { id: apiKey.id, workspaceId: workspace.id, lastUsedAt: null },
  });
});

await test("wrong, malformed, unknown, revoked and expired keys are rejected", async () => {
  const { key, apiKey } = await create();
  const wrongSecret = `${apiKey.keyPrefix}_${generateKey().key.slice(-43)}`;
  assert.equal(reason(await verifyApiKey(db, wrongSecret)), "unknown");
  assert.equal(reason(await verifyApiKey(db, generateKey().key)), "unknown");
  assert.equal(reason(await verifyApiKey(db, key.slice(0, -1))), "malformed");
  assert.equal(reason(await verifyApiKey(db, "' OR 1=1 --")), "malformed");

  await revokeApiKey(db, { workspaceId: workspace.id, id: apiKey.id });
  assert.equal(reason(await verifyApiKey(db, key)), "revoked");

  const expiring = await create(new Date(Date.now() + 300));
  assert.equal(reason(await verifyApiKey(db, expiring.key)), "accepted");
  await new Promise((resolve) => setTimeout(resolve, 350));
  assert.equal(reason(await verifyApiKey(db, expiring.key)), "expired");
});

await test("a key needs a name and a future expiry date", async () => {
  await assert.rejects(createApiKey(db, { workspaceId: workspace.id, name: " " }), /needs a name/);
  await assert.rejects(create(new Date()), /must be in the future/);
  await assert.rejects(create(new Date("invalid")), /must be in the future/);
});

await test("a workspace can revoke only its own keys, and the first time stays", async () => {
  const { key, apiKey } = await create();
  assert.equal(await revokeApiKey(db, { workspaceId: other.id, id: apiKey.id }), null);
  assert.equal(reason(await verifyApiKey(db, key)), "accepted");

  const first = await revokeApiKey(db, { workspaceId: workspace.id, id: apiKey.id });
  const second = await revokeApiKey(db, { workspaceId: workspace.id, id: apiKey.id });
  assert.ok(first?.revokedAt);
  assert.deepEqual(second, first);
});

await test("the last use is written at most once a minute, also under load", async () => {
  const { apiKey } = await create();
  const used = { id: apiKey.id, workspaceId: workspace.id, lastUsedAt: null as Date | null };
  const read = async () => {
    const row = await db.apiKey.findUniqueOrThrow({ where: { id: apiKey.id } });
    return row.lastUsedAt;
  };
  assert.equal(await read(), null);

  // A trigger counts how often PostgreSQL really writes the row.
  await db.$executeRaw`CREATE TABLE writes AS SELECT 0 AS id WHERE false`;
  await db.$executeRaw`
    CREATE FUNCTION count_write() RETURNS trigger LANGUAGE plpgsql AS
    $$ BEGIN INSERT INTO writes VALUES (1); RETURN NEW; END $$`;
  await db.$executeRaw`
    CREATE TRIGGER count_write AFTER UPDATE ON api_keys FOR EACH ROW EXECUTE FUNCTION count_write()`;
  const countWrites = async () =>
    (await db.$queryRaw<{ count: number }[]>`SELECT count(*)::int AS count FROM writes`)[0]?.count;

  await Promise.all(Array.from({ length: 20 }, () => recordKeyUse(db, used)));
  assert.equal(await countWrites(), 1);
  const firstUse = await read();
  assert.ok(firstUse && Date.now() - firstUse.getTime() < 5000);

  await recordKeyUse(db, { ...used, lastUsedAt: firstUse });
  assert.equal(await countWrites(), 1);

  const twoMinutesAgo = new Date(Date.now() - 120_000);
  await db.$executeRaw`UPDATE api_keys SET last_used_at = ${twoMinutesAgo} WHERE id = ${apiKey.id}::uuid`;
  await recordKeyUse(db, { ...used, lastUsedAt: twoMinutesAgo });
  assert.ok((await read())! > twoMinutesAgo);
});

// Runs even after a failed test.
await drop();
