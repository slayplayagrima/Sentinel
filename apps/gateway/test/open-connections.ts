// Loaded before the application, so that the shared clients are connected when
// the shutdown starts. The application itself connects only when it needs to.
import { prisma } from "@sentinel/database";
import { connectRedis } from "@sentinel/shared/redis";

await connectRedis();
await prisma.$queryRaw`SELECT 1`;
console.log("connections open");
