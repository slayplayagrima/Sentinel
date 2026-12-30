import assert from "node:assert/strict";
import { test } from "node:test";
import Fastify from "fastify";
import { HttpError, registerErrorHandlers } from "../src/errors.js";

const app = Fastify();
registerErrorHandlers(app);
app.get("/internal", () => {
  throw new Error("connect to postgresql://user:password@host failed");
});
app.get("/misleading", () => {
  throw Object.assign(new Error("internal detail"), { statusCode: 200 });
});
app.get("/expected", () => {
  throw new HttpError(409, "Already exists");
});
app.post("/body", () => "ok");

await test("details of an unexpected error stay on the server", async () => {
  for (const url of ["/internal", "/misleading"]) {
    const response = await app.inject(url);
    assert.equal(response.statusCode, 500);
    assert.deepEqual(response.json(), {
      ...{ statusCode: 500, error: "Internal Server Error", message: "Something went wrong" },
    });
  }
});

await test("expected errors keep their status and message", async () => {
  const conflict = await app.inject("/expected");
  assert.deepEqual(conflict.json(), {
    ...{ statusCode: 409, error: "Conflict", message: "Already exists" },
  });

  const headers = { "content-type": "application/json" };
  const badJson = await app.inject({ method: "POST", url: "/body", headers, payload: "{" });
  assert.equal(badJson.statusCode, 400);
});

await test("an unknown URL is not repeated in the response", async () => {
  const response = await app.inject("/missing?token=abc");
  assert.deepEqual(response.json(), { statusCode: 404, error: "Not Found", message: "Not found" });
});
