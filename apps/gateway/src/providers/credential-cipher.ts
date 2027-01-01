import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const ALGORITHM = "aes-256-gcm";
const KEY_BYTES = 32;
const NONCE_BYTES = 12;
const AUTH_TAG_BYTES = 16;
const VARIABLE = "CREDENTIAL_ENCRYPTION_KEYS";

/** The fields of a ProviderConfig row that hold the credential. */
export interface EncryptedCredential {
  encryptedCredential: Uint8Array<ArrayBuffer>;
  credentialNonce: Uint8Array<ArrayBuffer>;
  credentialAuthTag: Uint8Array<ArrayBuffer>;
  encryptionKeyVersion: number;
}

/** Where a credential belongs. It can only be decrypted for the same place. */
export interface CredentialOwner {
  workspaceId: string;
  provider: string;
  name: string;
}

/** A stored credential cannot be decrypted. The message contains nothing secret. */
export class CredentialError extends Error {}

export interface CredentialCipher {
  encrypt: (credential: string, owner: CredentialOwner) => EncryptedCredential;
  /** Throws CredentialError if the key is missing or anything was changed. */
  decrypt: (encrypted: EncryptedCredential, owner: CredentialOwner) => string;
}

/**
 * Reads "1:<key>" or "1:<key>,2:<key>". Each key is 32 random bytes in Base64.
 * The messages never repeat the value, because it is secret.
 */
function parseKeys(value: string | undefined): Map<number, Buffer> {
  if (!value) {
    throw new Error(`${VARIABLE} is not set. The gateway README explains how to create a key.`);
  }
  const keys = new Map<number, Buffer>();
  for (const entry of value.split(",")) {
    const [, version, encoded] = /^([1-9]\d{0,8}):([A-Za-z0-9+/]{43}=)$/.exec(entry.trim()) ?? [];
    const key = Buffer.from(encoded ?? "", "base64");
    // Comparing the text again refuses a mistyped last character, which Node.js would ignore.
    if (key.length !== KEY_BYTES || key.toString("base64") !== encoded) {
      throw new Error(`${VARIABLE} must look like 1:<key>, where <key> is 32 bytes in Base64`);
    }
    if (keys.has(Number(version))) throw new Error(`${VARIABLE} contains a version twice`);
    keys.set(Number(version), key);
  }
  return keys;
}

/**
 * Authenticated but not encrypted. It ties the result to one workspace, so a row
 * that is copied to another workspace inside the database cannot be decrypted.
 */
function ownerData(version: number, { workspaceId, provider, name }: CredentialOwner): Buffer {
  return Buffer.from(JSON.stringify(["provider-credential", version, workspaceId, provider, name]));
}

/** Encrypts with the newest key and decrypts with the key that each row names. */
export function createCredentialCipher(keysFromEnvironment: string | undefined): CredentialCipher {
  const keys = parseKeys(keysFromEnvironment);
  const newestVersion = Math.max(...keys.keys());

  return {
    encrypt(credential, owner) {
      // Random for every call. AES-GCM is broken if a key ever uses a nonce twice.
      const nonce = randomBytes(NONCE_BYTES);
      const cipher = createCipheriv(ALGORITHM, keys.get(newestVersion)!, nonce, {
        authTagLength: AUTH_TAG_BYTES,
      });
      cipher.setAAD(ownerData(newestVersion, owner));
      return {
        encryptedCredential: Buffer.concat([cipher.update(credential, "utf8"), cipher.final()]),
        credentialNonce: nonce,
        credentialAuthTag: new Uint8Array(cipher.getAuthTag()),
        encryptionKeyVersion: newestVersion,
      };
    },

    decrypt(encrypted, owner) {
      const version = encrypted.encryptionKeyVersion;
      const key = keys.get(version);
      if (!key) throw new CredentialError(`no encryption key with version ${version}`);
      try {
        const decipher = createDecipheriv(ALGORITHM, key, encrypted.credentialNonce, {
          authTagLength: AUTH_TAG_BYTES,
        });
        decipher.setAAD(ownerData(version, owner));
        decipher.setAuthTag(encrypted.credentialAuthTag);
        const decrypted = decipher.update(encrypted.encryptedCredential);
        // final() checks the tag and throws. Nothing may use the data before that.
        return Buffer.concat([decrypted, decipher.final()]).toString("utf8");
      } catch {
        throw new CredentialError("wrong encryption key, or the stored data was changed");
      }
    },
  };
}
