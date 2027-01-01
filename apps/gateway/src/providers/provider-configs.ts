import type { PrismaClient } from "@sentinel/database";
import type { CredentialCipher } from "./credential-cipher.js";

/**
 * A workspace may have several configs per provider if their names differ. The
 * gateway only uses this one, and the database allows it once per workspace and
 * provider, so there is never a choice to make.
 */
export const DEFAULT_CONFIG_NAME = "default";

interface ConfigKey {
  workspaceId: string;
  provider: string;
}
const uniqueKey = ({ workspaceId, provider }: ConfigKey) => ({
  workspaceId_provider_name: { workspaceId, provider, name: DEFAULT_CONFIG_NAME },
});

/** Refuses text that cannot be a credential. The message never repeats it. */
export function checkCredential(credential: string): void {
  // Also keeps line breaks out of the Authorization header.
  if (!/^[\x21-\x7e]{20,512}$/.test(credential)) {
    throw new Error("This is not an API key: expected 20 to 512 characters without spaces");
  }
  if (credential.startsWith("sntl_")) {
    throw new Error("This is a Sentinel API key. Enter the key from the provider.");
  }
}

/** Creates the config or replaces its credential. Takes effect with the next request. */
export async function saveCredential(
  db: PrismaClient,
  cipher: CredentialCipher,
  { workspaceId, provider, credential }: ConfigKey & { credential: string },
): Promise<void> {
  checkCredential(credential);
  const owner = { workspaceId, provider, name: DEFAULT_CONFIG_NAME };
  const encrypted = cipher.encrypt(credential, owner);
  await db.providerConfig.upsert({
    where: uniqueKey(owner),
    create: { ...owner, ...encrypted },
    update: encrypted,
    select: { id: true },
  });
}

/** Returns null if the workspace has no config. Throws if its credential cannot be decrypted. */
export async function loadCredential(
  db: PrismaClient,
  cipher: CredentialCipher,
  key: ConfigKey,
): Promise<string | null> {
  const config = await db.providerConfig.findUnique({ where: uniqueKey(key) });
  return config && cipher.decrypt(config, config);
}

/** Returns false if there was nothing to remove. */
export async function removeCredential(db: PrismaClient, key: ConfigKey): Promise<boolean> {
  const { workspaceId, provider } = key;
  const where = { workspaceId, provider, name: DEFAULT_CONFIG_NAME };
  return (await db.providerConfig.deleteMany({ where })).count > 0;
}
