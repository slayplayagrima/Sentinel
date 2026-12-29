import type { Server } from "node:http";

// Below the 10 seconds that Docker waits after SIGTERM before it kills a container.
const SHUTDOWN_TIMEOUT_MS = 8000;
// Leaves time to close the database connections within the 8 seconds.
const HTTP_CLOSE_TIMEOUT_MS = 5000;

export interface ShutdownStep {
  name: string;
  close: () => Promise<unknown>;
}

export interface ShutdownLog {
  info: (message: string) => void;
  error: (error: unknown, message: string) => void;
}

/**
 * Runs the steps in order, once, when the process receives SIGTERM or SIGINT,
 * then exits.
 * List whatever accepts new work first and the connections it relies on last.
 *
 * Returns the same function for other reasons to stop, such as a failed startup.
 */
export function handleShutdown(steps: ShutdownStep[], log: ShutdownLog) {
  let started = false;

  async function shutdown(reason: string, exitCode = 0): Promise<void> {
    if (started) {
      log.info(`Already shutting down, ignoring ${reason}`);
      return;
    }
    started = true;
    process.exitCode = exitCode;
    log.info(`Shutting down: ${reason}`);

    let current = "";
    // No unref() here. If a step is stuck and nothing else is open, this timer is
    // all that keeps the process alive. Without it, Node.js would exit with code 0.
    const deadline = setTimeout(() => {
      const error = new Error(`${current} did not close`);
      log.error(error, `Shutdown exceeded ${SHUTDOWN_TIMEOUT_MS} ms, forcing exit`);
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);

    for (const step of steps) {
      current = step.name;
      try {
        await step.close();
        log.info(`Closed ${step.name}`);
      } catch (error) {
        // Keep going, so that one failure does not leave the other connections open.
        log.error(error, `Failed to close ${step.name}`);
        process.exitCode = 1;
      }
    }

    clearTimeout(deadline);
    // Uses process.exitCode. Without this, a connection missing from the steps
    // would keep the process alive with no deadline left to stop it.
    process.exit();
  }

  // "on" and not "once": after "once", a second signal would kill the process
  // halfway through. Ctrl+C under pnpm can deliver the same signal twice.
  process.on("SIGTERM", (signal) => void shutdown(signal));
  process.on("SIGINT", (signal) => void shutdown(signal));

  return shutdown;
}

/**
 * Runs close(), which must close the server, and makes sure that open client
 * connections cannot hold it up. Requests in progress get up to 5 seconds.
 */
export async function closeHttpServer(
  server: Server,
  close: () => PromiseLike<unknown>,
): Promise<void> {
  // Node.js closes idle connections only once, at the start. A keep-alive
  // connection whose request finishes later would stay open for over a minute.
  const closeIdle = setInterval(() => server.closeIdleConnections(), 100);
  // Also covers connections that never sent a complete request, which browsers
  // open in advance.
  const closeAll = setTimeout(() => server.closeAllConnections(), HTTP_CLOSE_TIMEOUT_MS);
  try {
    await close();
  } finally {
    clearInterval(closeIdle);
    clearTimeout(closeAll);
  }
}
