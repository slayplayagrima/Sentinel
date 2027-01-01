import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { createCredentialCipher, CredentialError } from "../src/providers/credential-cipher.js";
import {
  loadCredential,
  removeCredential,
  saveCredential,
} from "../src/providers/provider-configs.js";
import { createDatabase } from "./helpers/database.js";
import { newEncryptionKey } from "./helpers/encryption-key.js";

const { db, drop } = await createDatabase("provider_configs");
const firstKey = newEncryptionKey(1);
const cipher = createCredentialCipher(firstKey);
const provider = "openai";
const newCredential = () => `test-credential-${randomUUID()}`;
const createWorkspace = async () => {
  const { id } = await db.workspace.create({ data: { name: "Test" } });
  return { workspaceId: id, provider };
};

await test("the database holds only the encrypted credential", async () => {
  const config = await createWorkspace();
  const credential = newCredential();
  await saveCredential(db, cipher, { ...config, credential });
  assert.equal(await loadCredential(db, cipher, config), credential);

  // The complete row as text, and the bytes of the credential in every column.
  const [row] = await db.$queryRaw<{ text: string }[]>`
    SELECT p::text AS text FROM provider_configs p WHERE workspace_id = ${config.workspaceId}::uuid`;
  assert.ok(!row!.text.includes(credential));
  assert.ok(!row!.text.includes(Buffer.from(credential).toString("hex")));
});

await test("another workspace cannot read the credential, not even with a copied row", async () => {
  const [a, b] = [await createWorkspace(), await createWorkspace()];
  await saveCredential(db, cipher, { ...a, credential: newCredential() });
  assert.equal(await loadCredential(db, cipher, b), null);

  const row = await db.providerConfig.findFirstOrThrow({ where: a, omit: { id: true } });
  await db.providerConfig.create({ data: { ...row, ...b } });
  await assert.rejects(loadCredential(db, cipher, b), CredentialError);
});

await test("an update replaces the credential completely", async () => {
  const config = await createWorkspace();
  await saveCredential(db, cipher, { ...config, credential: newCredential() });
  const before = await db.providerConfig.findFirstOrThrow({ where: config });

  const credential = newCredential();
  const newest = createCredentialCipher(`${firstKey},${newEncryptionKey(2)}`);
  await saveCredential(db, newest, { ...config, credential });
  const after = await db.providerConfig.findMany({ where: config });
  assert.equal(after.length, 1);
  assert.equal(after[0]!.id, before.id);
  assert.equal(after[0]!.encryptionKeyVersion, 2);
  assert.notDeepEqual(after[0]!.credentialNonce, before.credentialNonce);
  assert.equal(await loadCredential(db, newest, config), credential);
});

await test("parallel updates leave one complete credential", async () => {
  const config = await createWorkspace();
  const credentials = Array.from({ length: 10 }, newCredential);
  await Promise.all(
    credentials.map((credential) => saveCredential(db, cipher, { ...config, credential })),
  );
  assert.equal(await db.providerConfig.count({ where: config }), 1);
  assert.ok(credentials.includes((await loadCredential(db, cipher, config))!));
});

await test("with several configs, the one named default is always used", async () => {
  const config = await createWorkspace();
  const addOther = (name: string) => {
    const owner = { ...config, name };
    return db.providerConfig.create({
      data: { ...owner, ...cipher.encrypt(newCredential(), owner) },
    });
  };
  await addOther("a-first");
  assert.equal(await loadCredential(db, cipher, config), null);

  const credential = newCredential();
  await saveCredential(db, cipher, { ...config, credential });
  await addOther("z-last");
  assert.equal(await db.providerConfig.count({ where: config }), 3);
  assert.equal(await loadCredential(db, cipher, config), credential);

  // Changes and removals leave the others alone as well.
  assert.equal(await removeCredential(db, config), true);
  assert.equal(await removeCredential(db, config), false);
  assert.equal(await db.providerConfig.count({ where: config }), 2);
});

await test("text that cannot be a credential is refused, not stored and not repeated", async () => {
  const config = await createWorkspace();
  for (const credential of [
    ...["", "short", `${newCredential()}\nx: y`, `two ${newCredential()}`, "ä".repeat(30)],
    ...["a".repeat(513), `sntl_0123456789_${"a".repeat(43)}`],
  ]) {
    await assert.rejects(
      saveCredential(db, cipher, { ...config, credential }),
      (error: Error) => !credential || !error.message.includes(credential),
    );
  }
  assert.equal(await db.providerConfig.count({ where: config }), 0);
});

// Runs even after a failed test.
await drop();
