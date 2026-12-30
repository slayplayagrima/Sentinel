import { timingSafeEqual } from "node:crypto";
import type { PrismaClient } from "@sentinel/database";
import { generateKey, hashKey, isWellFormedKey } from "./key-format.js";

/** How exact lastUsedAt is. It saves a database write on almost every request. */
const LAST_USED_PRECISION_MS = 60_000;

/** The fields that may leave the server. The hash is left out on purpose. */
export const publicKeyFields = {
  id: true,
  name: true,
  keyPrefix: true,
  createdAt: true,
  lastUsedAt: true,
  expiresAt: true,
  revokedAt: true,
} as const;

export interface NewApiKey {
  workspaceId: string;
  name: string;
  expiresAt?: Date;
}

/** Returns the complete key. This is the only moment when it is available. */
export async function createApiKey(db: PrismaClient, { workspaceId, name, expiresAt }: NewApiKey) {
  const trimmedName = name.trim();
  if (!trimmedName) throw new Error("An API key needs a name");
  if (expiresAt && !(expiresAt.getTime() > Date.now())) {
    throw new Error("The expiry date of an API key must be in the future");
  }

  const { key, keyPrefix, keyHash } = generateKey();
  const apiKey = await db.apiKey.create({
    data: { workspaceId, name: trimmedName, expiresAt, keyPrefix, keyHash },
    select: publicKeyFields,
  });
  return { key, apiKey };
}

/**
 * Revokes a key of this workspace. Revoking it again keeps the first time.
 * Returns null when the workspace has no such key.
 */
export async function revokeApiKey(db: PrismaClient, key: { workspaceId: string; id: string }) {
  const { workspaceId, id } = key;
  await db.apiKey.updateMany({
    where: { id, workspaceId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
  return db.apiKey.findUnique({ where: { id, workspaceId }, select: publicKeyFields });
}

export interface VerifiedKey {
  id: string;
  workspaceId: string;
  lastUsedAt: Date | null;
}

export type Verification =
  | { ok: true; apiKey: VerifiedKey }
  /** The reason is for our logs only. The caller must not learn it. */
  | { ok: false; reason: "malformed" | "unknown" | "revoked" | "expired"; apiKeyId?: string };

/** Checks a key that a caller sent. Only reads from the database. */
export async function verifyApiKey(db: PrismaClient, key: string): Promise<Verification> {
  if (!isWellFormedKey(key)) return { ok: false, reason: "malformed" };

  // The hash covers the complete key and has a unique index, so one lookup is
  // enough. A caller cannot steer the hash, so its lookup time reveals nothing useful.
  const keyHash = hashKey(key);
  const found = await db.apiKey.findUnique({
    where: { keyHash },
    select: {
      id: true,
      workspaceId: true,
      keyHash: true,
      lastUsedAt: true,
      expiresAt: true,
      revokedAt: true,
    },
  });
  // Compares again in constant time, so that a wrong row can never be accepted.
  if (found?.keyHash.length !== keyHash.length || !timingSafeEqual(found.keyHash, keyHash)) {
    return { ok: false, reason: "unknown" };
  }

  const { id, workspaceId, lastUsedAt, expiresAt, revokedAt } = found;
  if (revokedAt) return { ok: false, reason: "revoked", apiKeyId: id };
  if (expiresAt && expiresAt.getTime() <= Date.now()) {
    return { ok: false, reason: "expired", apiKeyId: id };
  }
  return { ok: true, apiKey: { id, workspaceId, lastUsedAt } };
}

/** Call this only after verifyApiKey() accepted the key. */
export async function recordKeyUse(db: PrismaClient, apiKey: VerifiedKey): Promise<void> {
  const now = new Date();
  const staleBefore = new Date(now.getTime() - LAST_USED_PRECISION_MS);
  if (apiKey.lastUsedAt && apiKey.lastUsedAt > staleBefore) return;

  // Several requests can get here at once. PostgreSQL runs their updates one after
  // the other and checks the condition again, so only the first one writes.
  await db.apiKey.updateMany({
    where: {
      id: apiKey.id,
      workspaceId: apiKey.workspaceId,
      OR: [{ lastUsedAt: null }, { lastUsedAt: { lte: staleBefore } }],
    },
    data: { lastUsedAt: now },
  });
}
