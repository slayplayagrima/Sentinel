import type { PrismaClient } from "@sentinel/database";
import type { FastifyInstance } from "fastify";
import { publicKeyFields } from "../auth/api-keys.js";
import { notFound } from "../errors.js";

/** GET /v1/me tells a caller which workspace and API key it is using. */
export function registerMeRoute(app: FastifyInstance, db: PrismaClient): void {
  app.get("/v1/me", async (request) => {
    const { workspaceId, apiKeyId } = request.auth;
    const found = await db.apiKey.findUnique({
      where: { id: apiKeyId, workspaceId },
      select: { ...publicKeyFields, workspace: { select: { id: true, name: true } } },
    });
    if (!found) throw notFound();

    const { workspace, ...apiKey } = found;
    return { workspace, apiKey };
  });
}
