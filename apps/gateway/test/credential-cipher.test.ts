import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { createCredentialCipher } from "../src/providers/credential-cipher.js";
import { newEncryptionKey } from "./helpers/encryption-key.js";

const firstKey = newEncryptionKey(1);
const cipher = createCredentialCipher(firstKey);
const credential = `test-credential-${randomBytes(20).toString("hex")}`;
const owner = { workspaceId: "workspace-a", provider: "openai", name: "default" };
const refused = { name: "Error", message: /^(wrong encryption key|no encryption key)/ };

await test("a credential survives encryption and decryption", () => {
  const encrypted = cipher.encrypt(credential, owner);
  assert.equal(cipher.decrypt(encrypted, owner), credential);
  // The lengths that the database expects.
  assert.equal(encrypted.credentialNonce.length, 12);
  assert.equal(encrypted.credentialAuthTag.length, 16);
  assert.equal(encrypted.encryptionKeyVersion, 1);
  assert.ok(!Buffer.from(encrypted.encryptedCredential).includes(credential.slice(0, 8)));
});

await test("every encryption uses a new nonce and gives a different result", () => {
  const all = Array.from({ length: 1000 }, () => cipher.encrypt(credential, owner));
  const different = (bytes: Uint8Array[]) =>
    new Set(bytes.map((value) => Buffer.from(value).toString("hex"))).size;
  assert.equal(different(all.map((one) => one.credentialNonce)), 1000);
  assert.equal(different(all.map((one) => one.encryptedCredential)), 1000);
});

await test("a change to any stored field is detected", () => {
  const encrypted = cipher.encrypt(credential, owner);
  for (const field of ["encryptedCredential", "credentialNonce", "credentialAuthTag"] as const) {
    for (const position of [0, encrypted[field].length - 1]) {
      const changed = Uint8Array.from(encrypted[field]);
      changed[position]! ^= 1;
      assert.throws(() => cipher.decrypt({ ...encrypted, [field]: changed }, owner), refused);
    }
  }
  // GCM also allows short tags, which would be easy to guess.
  const credentialAuthTag = encrypted.credentialAuthTag.slice(0, 4);
  assert.throws(() => cipher.decrypt({ ...encrypted, credentialAuthTag }, owner), refused);
});

await test("a credential cannot be moved to another workspace, provider or name", () => {
  const encrypted = cipher.encrypt(credential, owner);
  for (const other of [{ workspaceId: "workspace-b" }, { provider: "other" }, { name: "other" }]) {
    assert.throws(() => cipher.decrypt(encrypted, { ...owner, ...other }), refused);
  }
});

await test("another encryption key does not work", () => {
  const encrypted = cipher.encrypt(credential, owner);
  const wrong = createCredentialCipher(newEncryptionKey(1));
  assert.throws(() => wrong.decrypt(encrypted, owner), refused);
});

await test("a new key version encrypts, and the old one still decrypts", () => {
  const old = cipher.encrypt(credential, owner);
  const secondKey = newEncryptionKey(2);
  // The order does not matter.
  for (const value of [`${firstKey},${secondKey}`, `${secondKey}, ${firstKey}`]) {
    const both = createCredentialCipher(value);
    assert.equal(both.decrypt(old, owner), credential);
    assert.equal(both.encrypt(credential, owner).encryptionKeyVersion, 2);
  }
  const onlySecond = createCredentialCipher(secondKey);
  assert.throws(() => onlySecond.decrypt(old, owner), /^Error: no encryption key with version 1$/);
  // The version is authenticated too.
  const both = createCredentialCipher(`${firstKey},${secondKey}`);
  assert.throws(() => both.decrypt({ ...old, encryptionKeyVersion: 2 }, owner), refused);
});

await test("a missing or invalid encryption key is refused and not repeated", () => {
  const key = firstKey.slice(2);
  assert.throws(() => createCredentialCipher(undefined), /is not set/);
  assert.throws(() => createCredentialCipher(""), /is not set/);
  for (const value of [
    ...["1:change-me", key, `0:${key}`, `-1:${key}`, `1.5:${key}`, `x:${key}`, `1:${key},`],
    ...[`1:${key}A`, `1:${key.slice(1)}`, `1:${key.slice(0, -1)}`, `1: ${key}`],
    `1:${randomBytes(16).toString("base64")}`,
    `1:${randomBytes(33).toString("base64")}`,
    `1:${randomBytes(32).toString("hex")}`,
    // Decodes to 32 bytes, but the last character has bits that do not belong to the key.
    `1:${"A".repeat(42)}B=`,
    `1:${key},1:${newEncryptionKey().slice(2)}`,
  ]) {
    assert.throws(
      () => createCredentialCipher(value),
      (error: Error) => {
        assert.match(error.message, /must look like|contains a version twice/);
        assert.ok(!error.message.includes(key.slice(0, 10)));
        return true;
      },
      value.slice(0, 4),
    );
  }
});
