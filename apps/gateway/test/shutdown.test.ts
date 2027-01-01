import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { freePort } from "./helpers/free-port.js";
import { newEncryptionKey } from "./helpers/encryption-key.js";

for (const signal of ["SIGTERM", "SIGINT"] as const) {
  await test(`the gateway closes its open connections and exits after ${signal}`, async () => {
    const port = await freePort();
    const child = spawn(
      process.execPath,
      ["--import", "tsx", "--import", "./test/open-connections.ts", "src/server.ts"],
      {
        env: { ...process.env, PORT: String(port), CREDENTIAL_ENCRYPTION_KEYS: newEncryptionKey() },
      },
    );
    let output = "";
    child.stdout.on("data", (chunk) => (output += String(chunk)));
    child.stderr.on("data", (chunk) => (output += String(chunk)));
    while (!output.includes(`:${port}`)) await once(child.stdout, "data");
    assert.match(output, /connections open/);

    const response = await fetch(`http://127.0.0.1:${port}/health`);
    assert.deepEqual(await response.json(), { status: "ok", service: "gateway" });

    const startedAt = performance.now();
    child.kill(signal);
    const [exitCode] = (await once(child, "close")) as [number | null];
    const elapsed = performance.now() - startedAt;

    assert.equal(exitCode, 0, output);
    assert.ok(elapsed < 2000, `took ${Math.round(elapsed)} ms`);
    const order = ["HTTP server", "Redis", "PostgreSQL"].map((name) =>
      output.indexOf(`Closed ${name}`),
    );
    assert.ok(!order.includes(-1), output);
    assert.deepEqual(
      order,
      order.toSorted((a, b) => a - b),
    );
    await assert.rejects(fetch(`http://127.0.0.1:${port}/health`));
  });
}
