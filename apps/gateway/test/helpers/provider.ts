import { once } from "node:events";
import { createServer, type IncomingHttpHeaders, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { json } from "node:stream/consumers";

export interface ReceivedRequest {
  method?: string;
  url?: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown>;
}
type Answer = (response: ServerResponse, request: ReceivedRequest) => unknown;

/** A real HTTP server that stands in for OpenAI. Each test sets its own answer. */
export async function startProvider() {
  const requests: ReceivedRequest[] = [];
  let answer: Answer = (response) => response.end();
  const server = createServer((request, response) => {
    void json(request).then((body) => {
      const { method, url, headers } = request;
      const received = { method, url, headers, body: body as ReceivedRequest["body"] };
      requests.push(received);
      return answer(response, received);
    });
  }).listen(0, "127.0.0.1");
  await once(server, "listening");

  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`,
    requests,
    answer: (next: Answer) => void (answer = next),
    close: () => {
      server.closeAllConnections();
      server.close();
    },
  };
}

export const sendJson = (response: ServerResponse, status: number, body: unknown) =>
  response.writeHead(status, { "content-type": "application/json" }).end(JSON.stringify(body));

export const startEvents = (response: ServerResponse) =>
  response.writeHead(200, { "content-type": "text/event-stream; charset=utf-8" });

export const chunk = (content: string) =>
  `data: ${JSON.stringify({
    ...{ id: "chatcmpl-1", object: "chat.completion.chunk", created: 1, model: "gpt-test" },
    choices: [{ index: 0, delta: { content }, finish_reason: null }],
  })}\n\n`;
export const DONE = "data: [DONE]\n\n";

/** Polls, because closing a connection takes a moment to reach the other side. */
export async function waitFor(condition: () => boolean | Promise<boolean>, what: string) {
  const deadline = performance.now() + 5000;
  while (!(await condition())) {
    if (performance.now() > deadline) throw new Error(`Waited 5 seconds for: ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}
