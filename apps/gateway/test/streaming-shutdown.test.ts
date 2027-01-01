import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { test } from "node:test";
import { createApiKey } from "../src/auth/api-keys.js";
import { createCredentialCipher } from "../src/providers/credential-cipher.js";
import { saveCredential } from "../src/providers/provider-configs.js";
import { createDatabase } from "./helpers/database.js";
import { newEncryptionKey } from "./helpers/encryption-key.js";
import { freePort } from "./helpers/free-port.js";
import { bearer } from "./helpers/gateway.js";
import { chunk, DONE, startEvents, startProvider } from "./helpers/provider.js";

const provider = await startProvider();
const { db, url, drop } = await createDatabase("streaming_shutdown");
const encryptionKey = newEncryptionKey();
const { id: workspaceId } = await db.workspace.create({ data: { name: "Test" } });
const { key } = await createApiKey(db, { workspaceId, name: "Test" });
const credential = `test-provider-${randomUUID()}`;
const config = { workspaceId, provider: "openai", credential };
await saveCredential(db, createCredentialCipher(encryptionKey), config);

/** The real process with a stream that has delivered its first event. */
async function startStream() {
  const imports = ["tsx", "./test/redirect-provider.ts"].flatMap((name) => ["--import", name]);
  const child = spawn(process.execPath, [...imports, "src/server.ts"], {
    env: {
      ...process.env,
      ...{ PORT: String(await freePort()), DATABASE_URL: url },
      ...{ CREDENTIAL_ENCRYPTION_KEYS: encryptionKey, TEST_PROVIDER_URL: provider.url },
    },
  });
  let output = "";
  child.stdout.on("data", (data) => (output += String(data)));
  child.stderr.on("data", (data) => (output += String(data)));
  while (!output.includes("listening")) await once(child.stdout, "data");
  const gateway = /http:\/\/127\.0\.0\.1:\d+/.exec(output)![0];

  const answering = new Promise<Parameters<typeof startEvents>[0]>((resolve) =>
    provider.answer((response) => {
      startEvents(response).write(chunk("one"));
      resolve(response);
    }),
  );
  const response = await fetch(`${gateway}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...bearer(key) },
    body: JSON.stringify({ model: "m", messages: [{ role: "user", content: "x" }], stream: true }),
  });
  const reader = response.body!.getReader();
  assert.equal(Buffer.from((await reader.read()).value).toString(), chunk("one"));

  const startedAt = performance.now();
  const exited = once(child, "close") as Promise<[number | null]>;
  child.kill("SIGTERM");
  const exit = async () => {
    const [exitCode] = await exited;
    assert.equal(exitCode, 0, output);
    assert.match(output, /Closed PostgreSQL/);
    assert.ok(!output.includes(credential) && !output.includes(key));
    return performance.now() - startedAt;
  };
  return { reader, upstream: await answering, exit };
}

await test("a stream that ends soon is delivered completely before the shutdown", async () => {
  const { reader, upstream, exit } = await startStream();
  await new Promise((resolve) => setTimeout(resolve, 500));
  upstream.end(chunk("two") + DONE);
  let rest = "";
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    rest += Buffer.from(part.value).toString();
  }
  assert.equal(rest, chunk("two") + DONE);
  const elapsed = await exit();
  assert.ok(elapsed < 2500, `took ${Math.round(elapsed)} ms`);
});

await test("an endless stream is cut off after 5 seconds and cancelled at the provider", async () => {
  const { reader, upstream, exit } = await startStream();
  const cancelled = once(upstream, "close");
  await assert.rejects(reader.read());
  await cancelled;
  const elapsed = await exit();
  assert.ok(elapsed > 4900 && elapsed < 7000, `took ${Math.round(elapsed)} ms`);
});

// Runs even after a failed test.
provider.close();
await drop();
