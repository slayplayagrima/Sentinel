import { createHash, randomBytes } from "node:crypto";

// Example: sntl_0123456789_<43 characters>
// - "sntl" lets people and secret scanners recognise the key.
// - The next 10 characters are random but not secret. They tell keys apart in lists.
// - The last part is the secret: 32 random bytes.
const KEY = /^(sntl_[0-9a-f]{10})_[A-Za-z0-9_-]{43}$/;
const KEY_ANYWHERE = /sntl_[0-9a-f]{10}_[A-Za-z0-9_-]+/g;

export interface GeneratedKey {
  /** The complete key. Show it once and never store or log it. */
  key: string;
  keyPrefix: string;
  keyHash: Buffer<ArrayBuffer>;
}

export function generateKey(): GeneratedKey {
  const keyPrefix = `sntl_${randomBytes(5).toString("hex")}`;
  const key = `${keyPrefix}_${randomBytes(32).toString("base64url")}`;
  return { key, keyPrefix, keyHash: hashKey(key) };
}

export function isWellFormedKey(value: string): boolean {
  return KEY.test(value);
}

/**
 * SHA-256 of the complete key. Passwords need a slow hash because people choose
 * guessable ones. A key has 256 random bits, so guessing is hopeless at any speed.
 */
export function hashKey(key: string): Buffer<ArrayBuffer> {
  return createHash("sha256").update(key).digest();
}

/** For text that ends up in logs, such as a URL that someone put a key in. */
export function redactKeys(text: string): string {
  return text.replace(KEY_ANYWHERE, "[redacted API key]");
}
