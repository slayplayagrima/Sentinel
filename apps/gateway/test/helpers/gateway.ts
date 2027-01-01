import { buildApp } from "../../src/app.js";
import { createApiKey } from "../../src/auth/api-keys.js";
import { createCredentialCipher } from "../../src/providers/credential-cipher.js";
import { createOpenAiAdapter } from "../../src/providers/openai.js";
import { saveCredential } from "../../src/providers/provider-configs.js";
import { createProviderService } from "../../src/providers/provider-service.js";
import { createDatabase } from "./database.js";
import { newEncryptionKey } from "./encryption-key.js";

export const bearer = (key: string) => ({ authorization: `Bearer ${key}` });

interface Options {
  /** Where the OpenAI adapter connects to. By default nothing listens there. */
  providerUrl?: string;
  timeoutMs?: number;
  streamIdleTimeoutMs?: number;
}

/** The real application with its own database. The log is collected in an array. */
export async function createGateway(name: string, options: Options = {}) {
  const { providerUrl = "http://127.0.0.1:1", timeoutMs = 5000 } = options;
  const { streamIdleTimeoutMs = 5000 } = options;
  const { db, drop } = await createDatabase(name);
  const log: string[] = [];
  const logStream = { write: (line: string) => void log.push(line) };
  const cipher = createCredentialCipher(newEncryptionKey());
  const openai = createOpenAiAdapter({ baseUrl: providerUrl, timeoutMs, streamIdleTimeoutMs });
  const providers = createProviderService({ db, cipher, adapters: { openai } });
  const app = buildApp({ db, providers, streamIdleTimeoutMs, logLevel: "trace", logStream });

  /** A workspace with an API key and, if given, a credential for OpenAI. */
  const createCaller = async (workspaceName: string, credential?: string) => {
    const workspace = await db.workspace.create({ data: { name: workspaceName } });
    const { key, apiKey } = await createApiKey(db, { workspaceId: workspace.id, name: "Test" });
    if (credential) {
      const config = { workspaceId: workspace.id, provider: "openai", credential };
      await saveCredential(db, cipher, config);
    }
    return { workspace, key, apiKey, headers: bearer(key) };
  };
  const close = async () => {
    await app.close();
    await drop();
  };
  return { app, db, cipher, log, createCaller, close };
}
