import assert from "node:assert/strict";
import { cp, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { createEmptyDatabase, prismaCommand, type TestDatabase } from "./helpers/database.js";

const prismaFolder = fileURLToPath(new URL("../prisma", import.meta.url));
const step2Migration = "20261229124935_init";

async function listTables({ db }: TestDatabase): Promise<string[]> {
  const rows = await db.$queryRaw<{ name: string }[]>`
    SELECT table_name AS name FROM information_schema.tables
    WHERE table_schema = 'public' ORDER BY table_name`;
  return rows.map((row) => row.name).filter((name) => name !== "_prisma_migrations");
}

/** Applies only the Step 2 migration, with the Prisma CLI and a copy of its files. */
async function deployStep2(url: string) {
  const folder = await mkdtemp(path.join(tmpdir(), "sentinel-step2-"));
  try {
    const migrations = path.join(folder, "migrations");
    await cp(path.join(prismaFolder, "schema.prisma"), path.join(folder, "schema.prisma"));
    await cp(
      path.join(prismaFolder, "migrations", step2Migration),
      path.join(migrations, step2Migration),
      { recursive: true },
    );
    await cp(
      path.join(prismaFolder, "migrations/migration_lock.toml"),
      path.join(migrations, "migration_lock.toml"),
    );
    const config = path.join(folder, "prisma.config.mjs");
    await writeFile(
      config,
      `export default {
        schema: "schema.prisma",
        migrations: { path: "migrations" },
        datasource: { url: process.env.DATABASE_URL },
      };`,
    );
    await prismaCommand(["migrate", "deploy", "--config", config], url);
  } finally {
    await rm(folder, { recursive: true });
  }
}

await test("the Prisma schema is valid", async () => {
  await prismaCommand(["validate"], "postgresql://unused");
});

await test("all migrations apply to an empty database and match the schema", async () => {
  const database = await createEmptyDatabase("fresh");
  try {
    await prismaCommand(["migrate", "deploy"], database.url);
    assert.deepEqual(await listTables(database), [
      "api_keys",
      "approval_requests",
      "budgets",
      "memberships",
      "policies",
      "provider_configs",
      "spans",
      "traces",
      "usage_records",
      "users",
      "workspaces",
    ]);

    // With --exit-code, any difference makes the command fail.
    await prismaCommand(
      [
        ...["migrate", "diff", "--exit-code", "--from-config-datasource"],
        ...["--to-schema", "prisma/schema.prisma"],
      ],
      database.url,
    );
  } finally {
    await database.drop();
  }
});

await test("a Step 2 database keeps its workspaces", async () => {
  const database = await createEmptyDatabase("existing");
  const { db, url } = database;
  const readWorkspaces = () =>
    db.$queryRaw`SELECT *, xmin::text, ctid::text FROM workspaces ORDER BY name`;
  try {
    await deployStep2(url);
    assert.deepEqual(await listTables(database), ["workspaces"]);
    await db.$executeRaw`
      INSERT INTO workspaces (id, name, created_at, updated_at) VALUES
        ('01945a3c-0000-7000-8000-000000000001', 'First', '2026-01-02T03:04:05.678Z', '2026-02-03T04:05:06.789Z'),
        ('01945a3c-0000-7000-8000-000000000002', 'Second', now(), now())`;
    const before = await readWorkspaces();

    await prismaCommand(["migrate", "deploy"], url);

    // xmin and ctid change when a row is written again, so the rows were not touched.
    assert.deepEqual(await readWorkspaces(), before);

    // The old rows work with the new tables.
    const workspace = await db.workspace.update({
      where: { id: "01945a3c-0000-7000-8000-000000000001" },
      data: { memberships: { create: { user: { create: { email: "ana@example.com" } } } } },
      include: { memberships: true },
    });
    assert.equal(workspace.memberships.length, 1);
  } finally {
    await database.drop();
  }
});

await test("running the migrations again changes nothing", async () => {
  const database = await createEmptyDatabase("repeat");
  try {
    await prismaCommand(["migrate", "deploy"], database.url);
    const output = await prismaCommand(["migrate", "deploy"], database.url);
    assert.match(output, /No pending migrations to apply/);

    const folders = await readdir(path.join(prismaFolder, "migrations"), { withFileTypes: true });
    const applied = await database.db.$queryRaw<{ count: number }[]>`
      SELECT count(*)::int AS count FROM _prisma_migrations WHERE finished_at IS NOT NULL`;
    assert.equal(applied[0]?.count, folders.filter((entry) => entry.isDirectory()).length);
  } finally {
    await database.drop();
  }
});
