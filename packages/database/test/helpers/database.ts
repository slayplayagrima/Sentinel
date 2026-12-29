import { execFile } from "node:child_process";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "../../src/generated/prisma/client.js";

const run = promisify(execFile);
const packageRoot = fileURLToPath(new URL("../..", import.meta.url));
const prismaCli = createRequire(import.meta.url).resolve("prisma/build/index.js");

/** Runs the real Prisma CLI. Rejects when it exits with an error. */
export async function prismaCommand(args: string[], databaseUrl: string): Promise<string> {
  const { stdout } = await run(process.execPath, [prismaCli, ...args], {
    cwd: packageRoot,
    env: { ...process.env, DATABASE_URL: databaseUrl },
  });
  return stdout;
}

export function connect(url: string): PrismaClient {
  return new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) });
}

export interface TestDatabase {
  url: string;
  db: PrismaClient;
  drop: () => Promise<void>;
}

/**
 * Creates an empty database next to the development database, on the same
 * server. The development database itself is never changed.
 */
export async function createEmptyDatabase(name: string): Promise<TestDatabase> {
  const developmentUrl = process.env.DATABASE_URL;
  if (!developmentUrl) throw new Error("DATABASE_URL is not set");

  const database = `sentinel_test_${name}_${process.pid}`;
  const url = new URL(developmentUrl);
  url.pathname = `/${database}`;

  const admin = connect(developmentUrl);
  await admin.$executeRawUnsafe(`CREATE DATABASE ${database}`);
  const db = connect(url.href);

  return {
    url: url.href,
    db,
    drop: async () => {
      await db.$disconnect();
      await admin.$executeRawUnsafe(`DROP DATABASE ${database} WITH (FORCE)`);
      await admin.$disconnect();
    },
  };
}

/** Creates a database and applies all migrations to it. */
export async function createDatabase(name: string): Promise<TestDatabase> {
  const database = await createEmptyDatabase(name);
  try {
    await prismaCommand(["migrate", "deploy"], database.url);
  } catch (error) {
    await database.drop();
    throw error;
  }
  return database;
}
