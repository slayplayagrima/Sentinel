import { parseArgs } from "node:util";
import { prisma } from "@sentinel/database";
import { createApiKey, revokeApiKey } from "../src/auth/api-keys.js";

const usage = `Usage:
  pnpm api-key create --name <name> --workspace <id> [--expires-in-days <days>]
  pnpm api-key create --name <name> --new-workspace <name> [--expires-in-days <days>]
  pnpm api-key revoke --workspace <id> --id <API key id>`;

async function create(values: Options): Promise<void> {
  const { name, "expires-in-days": days } = values;
  const newWorkspace = values["new-workspace"]?.trim();
  if (!name?.trim() || !values.workspace === !newWorkspace) throw new Error(usage);
  if (days !== undefined && !(Number(days) > 0 && Number(days) <= 3650)) {
    throw new Error("--expires-in-days must be a number above 0 and at most 3650");
  }
  const expiresAt = days ? new Date(Date.now() + Number(days) * 86_400_000) : undefined;

  const workspace = newWorkspace
    ? await prisma.workspace.create({ data: { name: newWorkspace } })
    : await prisma.workspace.findUnique({ where: { id: values.workspace } });
  if (!workspace) throw new Error("There is no workspace with this ID");

  const newKey = { workspaceId: workspace.id, name, expiresAt };
  const { key, apiKey } = await createApiKey(prisma, newKey);
  console.log(`Workspace:  ${workspace.name} (${workspace.id})`);
  console.log(`API key ID: ${apiKey.id}`);
  console.log(`Expires:    ${apiKey.expiresAt?.toISOString() ?? "never"}`);
  console.log(`API key:    ${key}`);
  console.log("Copy the API key now. It cannot be shown again.");
}

async function revoke({ workspace, id }: Options): Promise<void> {
  if (!workspace || !id) throw new Error(usage);
  const apiKey = await revokeApiKey(prisma, { workspaceId: workspace, id });
  if (!apiKey) throw new Error("This workspace has no API key with this ID");
  console.log(`Revoked ${apiKey.keyPrefix} (${apiKey.name}) at ${apiKey.revokedAt?.toISOString()}`);
}

function readArguments() {
  const text = { type: "string" } as const;
  return parseArgs({
    allowPositionals: true,
    options: {
      ...{ name: text, workspace: text, id: text },
      ...{ "new-workspace": text, "expires-in-days": text },
    },
  });
}
type Options = ReturnType<typeof readArguments>["values"];

try {
  const { positionals, values } = readArguments();
  if (positionals.join() === "create") await create(values);
  else if (positionals.join() === "revoke") await revoke(values);
  else throw new Error(usage);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
