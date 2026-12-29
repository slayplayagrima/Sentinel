import { createServer, type Server } from "node:http";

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
