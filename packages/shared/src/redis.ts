import { createClient } from "redis";

/** One attempt to open the network connection. The client then tries again. */
const CONNECT_ATTEMPT_TIMEOUT_MS = 5000;
/** How long connectRedis() waits in total, across several attempts. */
const CONNECT_TIMEOUT_MS = 10_000;
/** One command, both while it waits to be sent and while it waits for a reply. */
const COMMAND_TIMEOUT_MS = 5000;
/** How long closeRedis() waits for commands in progress. */
const CLOSE_TIMEOUT_MS = 2000;

const url = process.env.REDIS_URL;
if (!url) {
  throw new Error("REDIS_URL is not set. Copy .env.example to .env in the repository root.");
}

/** The shared client. Importing it opens no connection: call connectRedis() first. */
export const redis = createClient({
  url,
  socket: { connectTimeout: CONNECT_ATTEMPT_TIMEOUT_MS },
  // Without rejectInFlight, the timeout covers only commands that were not sent yet.
  commandOptions: { timeout: COMMAND_TIMEOUT_MS, rejectInFlight: true },
});

// Without a listener, Node.js treats an "error" event as fatal and stops the
// process. The client reconnects by itself, so logging is enough here.
redis.on("error", (error: NodeJS.ErrnoException) => {
  console.error("Redis error:", error.message || error.code);
});

let connection: Promise<unknown> | undefined;

/**
 * Safe to call more than once: every caller shares the same connection.
 *
 * Rejects when Redis is not ready in time. The client keeps trying in the
 * background, so call closeRedis() to give up completely.
 */
export async function connectRedis(): Promise<void> {
  connection ??= redis.connect().catch((error: unknown) => {
    connection = undefined;
    throw error;
  });

  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(`Redis did not connect within ${CONNECT_TIMEOUT_MS} ms`));
    }, CONNECT_TIMEOUT_MS);
  });

  try {
    await Promise.race([connection, timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Lets commands in progress finish, then disconnects. */
export async function closeRedis(): Promise<void> {
  connection = undefined;

  if (!redis.isReady) {
    // Still trying to connect, so there is nothing to wait for.
    if (redis.isOpen) redis.destroy();
    return;
  }

  const timer = setTimeout(() => {
    console.error(`Redis did not finish within ${CLOSE_TIMEOUT_MS} ms, disconnecting anyway`);
    redis.destroy();
  }, CLOSE_TIMEOUT_MS);
  try {
    await redis.close();
  } finally {
    clearTimeout(timer);
  }
}
