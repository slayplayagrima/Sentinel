function readPort(value: string | undefined, fallback: number): number {
  if (!value) return fallback;

  const port = Number(value);
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`PORT must be a whole number from 1 to 65535, received "${value}"`);
  }
  return port;
}

/** Read once at startup, so a bad value stops the process immediately. */
export const env = {
  host: process.env.HOST || "127.0.0.1",
  port: readPort(process.env.PORT, 4001),
};
