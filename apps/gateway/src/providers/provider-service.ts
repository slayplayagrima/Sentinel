import type { PrismaClient } from "@sentinel/database";
import { type CredentialCipher, CredentialError } from "./credential-cipher.js";
import type { ChatRequest, ChatResult, ProviderAdapter } from "./provider-adapter.js";
import { loadCredential } from "./provider-configs.js";
import { ProviderError } from "./provider-error.js";

export interface ProviderService {
  /** The workspace must come from request.auth and never from the request itself. */
  chat: (
    workspaceId: string,
    request: Omit<ChatRequest, "credential">,
  ) => Promise<ChatResult & { provider: string }>;
}

export interface ProviderServiceOptions {
  db: PrismaClient;
  cipher: CredentialCipher;
  adapters: { openai: ProviderAdapter };
}

/** Finds the provider and the credential of a workspace, and sends the request there. */
export function createProviderService(options: ProviderServiceOptions): ProviderService {
  const { db, cipher, adapters } = options;

  return {
    async chat(workspaceId, request) {
      // The only provider so far. With a second one, the choice belongs here.
      const provider = "openai";
      const credential = await readCredential(workspaceId, provider);
      return { provider, ...(await adapters[provider].chat({ ...request, credential })) };
    },
  };

  async function readCredential(workspaceId: string, provider: string): Promise<string> {
    let credential: string | null;
    try {
      credential = await loadCredential(db, cipher, { workspaceId, provider });
    } catch (error) {
      // A database failure is an ordinary 500. This is a problem with the credential itself.
      if (error instanceof CredentialError) {
        throw new ProviderError("provider_credential_unreadable", { reason: error.message });
      }
      throw error;
    }
    if (credential === null) throw new ProviderError("provider_not_configured");
    return credential;
  }
}
