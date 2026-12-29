import { createServer, type Server } from "node:http";
import { closeHttpServer } from "@sentinel/shared/shutdown";

/** The worker has no API. This server only reports that the process is alive. */
export function createHealthServer(): Server {
  return createServer((request, response) => {
    const isHealthCheck = request.method === "GET" && request.url === "/health";

    response.writeHead(isHealthCheck ? 200 : 404, { "content-type": "application/json" });
    response.end(
      JSON.stringify(isHealthCheck ? { status: "ok", service: "worker" } : { error: "Not Found" }),
    );
  });
}

/** Refuses new requests and waits for the current ones. */
export async function closeHealthServer(server: Server): Promise<void> {
  // close() reports an error when the server never started, which is fine here.
  if (!server.listening) return;

  await closeHttpServer(
    server,
    () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
      }),
  );
}
