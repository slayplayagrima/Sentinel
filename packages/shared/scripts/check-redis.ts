import { closeRedis, connectRedis, redis } from "../src/redis.js";

try {
  await connectRedis();
  await redis.ping();
  console.log("Redis connection OK");
} catch (error) {
  console.error("Redis connection failed:", error instanceof Error ? error.message : error);
  process.exitCode = 1;
} finally {
  await closeRedis();
}
