const LOG_LEVELS = ["fatal", "error", "warn", "info", "debug", "trace", "silent"];

function readPort(value: string | undefined, fallback: number): number {
  if (!value) return fallback;

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT must be a whole number from 1 to 65535, received "${value}"`);
  }
  return port;
}

function readLogLevel(value: string | undefined): string {
  if (!value) return "info";

  if (!LOG_LEVELS.includes(value)) {
    throw new Error(`LOG_LEVEL must be one of ${LOG_LEVELS.join(", ")}, received "${value}"`);
  }
  return value;
}

function readMilliseconds(name: string, fallback: number): number {
  const value = process.env[name];
  if (!value) return fallback;

  const milliseconds = Number(value);
  // fetch() itself gives up after 300 seconds, so a higher value would have no effect.
  if (!Number.isInteger(milliseconds) || milliseconds < 1 || milliseconds >= 300_000) {
    throw new Error(`${name} must be a whole number from 1 to 299999, received "${value}"`);
  }
  return milliseconds;
}

/** Read once at startup, so a bad value stops the process before it takes traffic. */
export const env = {
  host: process.env.HOST || "127.0.0.1",
  port: readPort(process.env.PORT, 4000),
  logLevel: readLogLevel(process.env.LOG_LEVEL),
  providerTimeoutMs: readMilliseconds("PROVIDER_TIMEOUT_MS", 180_000),
  streamIdleTimeoutMs: readMilliseconds("STREAM_IDLE_TIMEOUT_MS", 60_000),
};
