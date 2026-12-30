import type { PrismaClient } from "@sentinel/database";
// This helper creates a temporary database and applies the real migrations. It is
// test code, so the database package does not export it.
import { createDatabase as createTestDatabase } from "../../../../packages/database/test/helpers/database.js";

export async function createDatabase(name: string) {
  const { db, url, drop } = await createTestDatabase(`gateway_${name}`);
  // The helper uses the source of the client and the gateway its build. They are the
  // same code, but TypeScript treats them as two types.
  return { db: db as unknown as PrismaClient, url, drop };
}
