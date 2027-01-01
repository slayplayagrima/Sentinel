import { text } from "node:stream/consumers";
import { Writable } from "node:stream";
import { createInterface } from "node:readline/promises";
import { parseArgs } from "node:util";
import { prisma } from "@sentinel/database";
import { createCredentialCipher } from "../src/providers/credential-cipher.js";
import { removeCredential, saveCredential } from "../src/providers/provider-configs.js";

const usage = `Usage:
  pnpm provider set --workspace <id>
  pnpm provider remove --workspace <id>

"set" asks for the OpenAI API key, or reads it from standard input. It does not
accept the key as an argument, because arguments end up in the shell history.`;

const PROVIDER = "openai";

/** Reads the key without showing it, and never from the arguments. */
async function readSecret(): Promise<string> {
  if (!process.stdin.isTTY) return (await text(process.stdin)).trim();

  process.stderr.write("OpenAI API key (hidden): ");
  // readline repeats what is typed on its output, so this output discards everything.
  const output = new Writable({ write: (_chunk, _encoding, done) => done() });
  const input = createInterface({ input: process.stdin, output, terminal: true, historySize: 0 });
  const cancelled = new AbortController();
  input.on("SIGINT", () => cancelled.abort());
  input.on("close", () => cancelled.abort());
  try {
    return (await input.question("", { signal: cancelled.signal })).trim();
  } catch {
    throw new Error("Cancelled. Nothing was changed.");
  } finally {
    input.close();
    process.stderr.write("\n");
  }
}

try {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { workspace: { type: "string" } },
  });
  const action = positionals.join();
  const id = values.workspace;
  if ((action !== "set" && action !== "remove") || !id) throw new Error(usage);
  if (!/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id)) {
    throw new Error("--workspace must be the ID of a workspace");
  }
  const workspace = await prisma.workspace.findUnique({ where: { id } });
  if (!workspace) throw new Error("There is no workspace with this ID");

  const config = { workspaceId: workspace.id, provider: PROVIDER };
  if (action === "set") {
    // First, so that a missing encryption key is reported before anyone types a secret.
    const cipher = createCredentialCipher(process.env.CREDENTIAL_ENCRYPTION_KEYS);
    await saveCredential(prisma, cipher, { ...config, credential: await readSecret() });
    console.log(`Saved the OpenAI API key of ${workspace.name} (${workspace.id}), encrypted.`);
  } else {
    const removed = await removeCredential(prisma, config);
    if (!removed) throw new Error("This workspace has no OpenAI API key");
    console.log(`Removed the OpenAI API key of ${workspace.name} (${workspace.id}).`);
  }
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
