import { randomBytes, randomUUID } from "node:crypto";
import type { PrismaClient } from "../../src/generated/prisma/client.js";

// Each function creates one valid row, so that a test only spells out what it is about.

export const createWorkspace = (db: PrismaClient, name = "Test") =>
  db.workspace.create({ data: { name } });

export const createUser = (db: PrismaClient) =>
  db.user.create({ data: { email: `${randomUUID()}@example.com` } });

export const createApiKey = (db: PrismaClient, workspaceId: string) =>
  db.apiKey.create({
    data: { workspaceId, name: "CI", keyPrefix: "example-ab12", keyHash: randomBytes(32) },
  });

export const createTrace = (db: PrismaClient, workspaceId: string, apiKeyId?: string) =>
  db.trace.create({ data: { workspaceId, apiKeyId, requestId: randomUUID() } });

export const createSpan = (
  db: PrismaClient,
  trace: { id: string; workspaceId: string },
  parentSpanId?: string,
) =>
  db.span.create({
    data: {
      workspaceId: trace.workspaceId,
      traceId: trace.id,
      parentSpanId,
      name: "step",
      type: "tool",
    },
  });

export const providerConfig = (workspaceId: string) => ({
  workspaceId,
  provider: "openai",
  name: "Production",
  encryptedCredential: randomBytes(48),
  credentialNonce: randomBytes(12),
  credentialAuthTag: randomBytes(16),
  encryptionKeyVersion: 1,
});

export const usageRecord = (workspaceId: string, traceId?: string) => ({
  workspaceId,
  traceId,
  idempotencyKey: randomUUID(),
  provider: "openai",
  model: "test-model",
  inputTokens: 100,
  outputTokens: 20,
  cost: "0.0012",
  currency: "USD",
});

export const approvalRequest = (workspaceId: string, traceId?: string) => ({
  workspaceId,
  traceId,
  action: "send_email",
  payload: { recipients: 3 },
});
