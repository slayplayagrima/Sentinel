import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { test } from "node:test";
import { generateKey, hashKey, isWellFormedKey, redactKeys } from "../src/auth/key-format.js";

await test("a key has a readable prefix, 32 random bytes and a 32-byte hash", () => {
  const { key, keyPrefix, keyHash } = generateKey();
  assert.ok(isWellFormedKey(key));
  assert.ok(key.startsWith(`${keyPrefix}_`));
  assert.equal(keyPrefix.length, 15);
  assert.equal(Buffer.from(key.slice(keyPrefix.length + 1), "base64url").length, 32);
  assert.deepEqual(keyHash, createHash("sha256").update(key).digest());
  assert.deepEqual(hashKey(key), keyHash);
});

await test("keys, prefixes and hashes do not repeat", () => {
  const keys = Array.from({ length: 1000 }, generateKey);
  assert.equal(new Set(keys.map(({ key }) => key)).size, 1000);
  assert.equal(new Set(keys.map(({ keyPrefix }) => keyPrefix)).size, 1000);
  assert.equal(new Set(keys.map(({ keyHash }) => keyHash.toString("hex"))).size, 1000);
});

await test("anything that is not exactly a key is malformed", () => {
  const { key, keyPrefix } = generateKey();
  for (const value of [
    ...["", keyPrefix, `${keyPrefix}_`, key.slice(0, -1), `${key}x`, ` ${key}`, `${key}\n`],
    ...[key.toUpperCase(), key.replace("sntl", "other"), "x".repeat(100_000)],
  ]) {
    assert.equal(isWellFormedKey(value), false, JSON.stringify(value.slice(0, 80)));
  }
});

await test("keys are removed from text for the log", () => {
  const { key } = generateKey();
  assert.equal(redactKeys(`/v1/me?key=${key}&page=2`), "/v1/me?key=[redacted API key]&page=2");
});
