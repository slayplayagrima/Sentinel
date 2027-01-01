import { randomBytes } from "node:crypto";

/** A value for CREDENTIAL_ENCRYPTION_KEYS. New for every run, so no key is in the repository. */
export const newEncryptionKey = (version = 1) => `${version}:${randomBytes(32).toString("base64")}`;
