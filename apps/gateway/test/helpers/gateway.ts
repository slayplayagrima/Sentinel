import { buildApp } from "../../src/app.js";
import { createApiKey } from "../../src/auth/api-keys.js";
import { createDatabase } from "./database.js";

export const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

/** The real application with its own database. The log is collected in an array. */
export async function createGateway(name: string) {
  const { db, drop } = await createDatabase(name);
  const log: string[] = [];
  const logStream = { write: (line: string) => void log.push(line) };
  const app = buildApp({ db, logLevel: "trace", logStream });

  const createCaller = async (workspaceName: string) => {
    const workspace = await db.workspace.create({ data: { name: workspaceName } });
    const { key, apiKey } = await createApiKey(db, { workspaceId: workspace.id, name: "Test" });
    return { workspace, key, apiKey, headers: bearer(key) };
  };
  const close = async () => {
    await app.close();
    await drop();
  };
  return { app, db, log, createCaller, close };
}
