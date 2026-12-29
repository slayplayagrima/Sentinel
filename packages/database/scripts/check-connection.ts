import { prisma } from "../src/index.js";

try {
  await prisma.$queryRaw`SELECT 1`;
  console.log("PostgreSQL connection OK");
} catch (error) {
  console.error("PostgreSQL connection failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await prisma.$disconnect();
}
