// Below the 10 seconds that Docker waits after SIGTERM before it kills a container.
const SHUTDOWN_TIMEOUT_MS = 8000;

export interface ShutdownStep {
  name: string;
  close: () => Promise<unknown>;
}

export interface ShutdownLog {
  info: (message: string) => void;
  error: (error: unknown, message: string) => void;
}

/**
 * Runs the steps in order, once, when the process receives SIGTERM or SIGINT.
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
    // unref() lets the process exit earlier, as soon as nothing keeps it running.
    setTimeout(() => {
      const problem = current ? `${current} did not close` : "something is still open";
      log.error(new Error(problem), `Shutdown exceeded ${SHUTDOWN_TIMEOUT_MS} ms, forcing exit`);
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS).unref();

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
    current = "";
  }

  // "on" and not "once": after "once", a second signal would kill the process
  // halfway through. Ctrl+C under pnpm can deliver the same signal twice.
  process.on("SIGTERM", (signal) => void shutdown(signal));
  process.on("SIGINT", (signal) => void shutdown(signal));

  return shutdown;
}
