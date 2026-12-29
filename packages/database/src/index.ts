import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client.js";

export { Prisma } from "./generated/prisma/client.js";
export type * from "./generated/prisma/client.js";

/** Also covers waiting for a free connection when the whole pool is busy. */
const CONNECTION_TIMEOUT_MS = 5000;

function readPositiveInteger(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;

  const number = Number(value);
  if (!Number.isSafeInteger(number) || number < 1) {
    throw new Error(`${name} must be a whole number above 0, received "${value}"`);
  }
  return number;
}

function createPrismaClient(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error("DATABASE_URL is not set. Copy .env.example to .env in the repository root.");
  }

  const statementTimeout = readPositiveInteger("DATABASE_STATEMENT_TIMEOUT_MS", 30_000);
  const adapter = new PrismaPg({
    connectionString,
    max: readPositiveInteger("DATABASE_POOL_MAX", 10),
    connectionTimeoutMillis: CONNECTION_TIMEOUT_MS,
    // PostgreSQL cancels the query itself, so no work continues on the server.
    statement_timeout: statementTimeout,
    // A backstop in this process, for when PostgreSQL cannot answer at all.
    query_timeout: statementTimeout + 5000,
  });
  return new PrismaClient({ adapter });
}

// Hot reload can run this module again inside the same process. globalThis
// survives that, so development reuses one client instead of adding a new pool.
const globalForPrisma = globalThis as typeof globalThis & { sentinelPrisma?: PrismaClient };

/** The shared client. It opens its first connection when the first query runs. */
export const prisma = globalForPrisma.sentinelPrisma ?? createPrismaClient();

if (process.env.NODE_ENV !== "production") {
  globalForPrisma.sentinelPrisma = prisma;
}
