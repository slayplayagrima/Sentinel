import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const fixture = fileURLToPath(new URL("fixtures/app.ts", import.meta.url));

async function run(scenario: string, signals: NodeJS.Signals[]) {
  const child = spawn(process.execPath, ["--import", "tsx", fixture, scenario]);
  let output = "";
  child.stdout.on("data", (chunk) => (output += String(chunk)));
  while (!output.includes("ready")) await once(child.stdout, "data");

  const closed = once(child, "close") as Promise<[number | null]>;
  const startedAt = performance.now();
  for (const signal of signals) {
    child.kill(signal);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const [exitCode] = await closed;
  return { exitCode, output, elapsed: performance.now() - startedAt };
}

const count = (text: string, part: string) => text.split(part).length - 1;

await test("repeated signals run the cleanup once", async () => {
  const { exitCode, output } = await run("normal", ["SIGTERM", "SIGINT", "SIGTERM"]);
  assert.equal(exitCode, 0);
  assert.equal(count(output, "Closed first"), 1);
  assert.equal(count(output, "Closed second"), 1);
  assert.equal(count(output, "Already shutting down"), 2);
  assert.ok(output.indexOf("Closed first") < output.indexOf("Closed second"));
});

await test("a failing step is reported and the next step still runs", async () => {
  const { exitCode, output } = await run("failing", ["SIGTERM"]);
  assert.equal(exitCode, 1);
  assert.match(output, /Failed to close first Error: close failed/);
  assert.match(output, /Closed second/);
});

for (const [scenario, situation] of [
  ["stuck", "other work is still open"],
  ["stuck-alone", "nothing else keeps the process alive"],
] as const) {
  await test(`a step that never finishes is cut off after 8 seconds while ${situation}`, async () => {
    const { exitCode, output, elapsed } = await run(scenario, ["SIGTERM"]);
    assert.equal(exitCode, 1, output);
    assert.match(output, /first did not close/);
    assert.doesNotMatch(output, /Closed/);
    assert.ok(elapsed > 7900 && elapsed < 9000, `took ${Math.round(elapsed)} ms`);
  });
}

await test("the process exits after the cleanup even if something was left open", async () => {
  const { exitCode, output, elapsed } = await run("leftover", ["SIGTERM"]);
  assert.equal(exitCode, 0);
  assert.match(output, /Closed second/);
  assert.ok(elapsed < 2000, `took ${Math.round(elapsed)} ms`);
});
