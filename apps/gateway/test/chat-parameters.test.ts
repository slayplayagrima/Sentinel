import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { SUPPORTED_PARAMETERS } from "../src/routes/chat-request.js";
import { createGateway } from "./helpers/gateway.js";
import { chunk, DONE, sendJson, startEvents, startProvider } from "./helpers/provider.js";

const provider = await startProvider();
const { app, createCaller, close } = await createGateway("parameters", {
  providerUrl: provider.url,
});
const secrets = [`test-provider-a-${randomUUID()}`, `test-provider-b-${randomUUID()}`] as const;
const a = await createCaller("A", secrets[0]);
const b = await createCaller("B", secrets[1]);
const gateway = await app.listen({ host: "127.0.0.1", port: 0 });
provider.answer((response, { body }) =>
  body.stream === true
    ? startEvents(response).end(chunk("x") + DONE)
    : sendJson(response, 200, { object: "chat.completion", choices: [] }),
);

const post = (payload: unknown, headers: Record<string, string> = a.headers) =>
  fetch(`${gateway}/v1/chat/completions`, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(payload),
  });
const base = { model: "gpt-test", messages: [{ role: "user", content: "hi" }] };

const weather = {
  type: "function",
  function: {
    name: "get_weather",
    description: "Weather of a city",
    strict: true,
    // Everything here belongs to the caller, also names that the gateway uses itself.
    parameters: {
      type: "object",
      properties: {
        city: { type: ["string", "null"], enum: ["Delhi", "Zürich 🌧️", null], default: null },
        model: { $ref: "#/$defs/x", minimum: -0.5, multipleOf: 0.25 },
        constructor: { type: "string", pattern: "^\\d+\\\\$" },
      },
      required: ["city"],
      additionalProperties: false,
      $defs: { x: { type: "number" } },
    },
  },
};
const grammar = {
  type: "custom",
  custom: {
    name: "sql",
    format: { type: "grammar", grammar: { syntax: "lark", definition: "start: /a+/" } },
  },
};
const jsonSchema = {
  type: "json_schema",
  json_schema: {
    ...{ name: "answer", description: "x", strict: true },
    schema: { type: "object", properties: { ok: { type: "boolean" } }, required: ["ok"] },
  },
};
const image = {
  type: "image_url",
  image_url: { url: "data:image/png;base64,AA==", detail: "low" },
};
const toolCall = { id: "call_1", type: "function", function: { name: "f", arguments: '{"a": 1}' } };

/** Valid values of every parameter, with both ends of each range. */
const valid: Record<string, unknown[]> = {
  model: ["gpt-4o", "ft:gpt-4o:org:name:id", "m".repeat(256)],
  messages: [
    [
      { role: "developer", content: "x", name: "n" },
      { role: "system", content: [{ type: "text", text: "x" }] },
      { role: "user", content: [{ type: "text", text: "ü 🙂 \n" }, image] },
      { role: "assistant", content: null, tool_calls: [toolCall] },
      { role: "tool", tool_call_id: "call_1", content: "" },
    ],
  ],
  stream: [true, false, null],
  stream_options: [{ include_usage: true, include_obfuscation: false }, {}],
  temperature: [0, 0.7, 2, null],
  top_p: [0, 0.1, 1, null],
  presence_penalty: [-2, 0, 2, null],
  frequency_penalty: [-2, 0, 2, null],
  logit_bias: [{ "50256": -100, "1": 100 }, {}, null],
  seed: [0, -5, Number.MAX_SAFE_INTEGER, null],
  max_tokens: [1, 4096, null],
  max_completion_tokens: [1, 128_000, null],
  n: [1, 128, null],
  stop: ["", "END", ["a"], ["a", "\n", "c", "d"], null],
  logprobs: [true, false, null],
  top_logprobs: [0, 20, null],
  response_format: [{ type: "text" }, { type: "json_object" }, jsonSchema],
  tools: [[weather, grammar], [{ type: "function", function: { name: "f" } }], []],
  tool_choice: [
    ...["none", "auto", "required", { type: "function", function: { name: "f" } }],
    { type: "custom", custom: { name: "sql" } },
    {
      type: "allowed_tools",
      allowed_tools: { mode: "auto", tools: [{ type: "function", function: { name: "f" } }] },
    },
  ],
  parallel_tool_calls: [true, false],
  functions: [[weather.function]],
  function_call: ["none", "auto", { name: "f" }],
  user: ["user-1", ""],
  safety_identifier: ["id"],
  store: [true, false, null],
  metadata: [{ team: "x" }, null],
  prompt_cache_key: ["key"],
  reasoning_effort: ["low", "a-value-from-the-future", null],
  verbosity: ["low"],
  service_tier: ["auto"],
  prompt_cache_retention: ["24h"],
  modalities: [["text", "audio"]],
  prompt_cache_options: [{ mode: "explicit", ttl: "30m" }],
  audio: [{ voice: "alloy", format: "mp3" }],
  prediction: [{ type: "content", content: "x" }],
  moderation: [{ model: "omni-moderation-latest" }],
  web_search_options: [{ search_context_size: "low" }],
};

const invalidTool = (definition: unknown) => [{ type: "function", function: definition }];

/** Invalid values, each with the place that the error must name. */
const invalid: [parameter: string, value: unknown, place?: string][] = [
  ...[null, 5, "", " ", "m".repeat(257)].map((value) => ["model", value] as [string, unknown]),
  ...[null, "hi", {}, []].map((value) => ["messages", value] as [string, unknown]),
  ["messages", ["hi"], "messages[0]"],
  ["messages", [{ role: "user" }, { role: "robot" }], "messages[1].role"],
  ...["true", 1, {}].map((value) => ["stream", value] as [string, unknown]),
  ["stream_options", true],
  ["stream_options", { include_usage: "yes" }, "stream_options.include_usage"],
  ...["1", -0.1, 2.1, true, []].map((value) => ["temperature", value] as [string, unknown]),
  ...["1", -0.1, 1.1].map((value) => ["top_p", value] as [string, unknown]),
  ...["1", -2.1, 2.1].map((value) => ["presence_penalty", value] as [string, unknown]),
  ...["1", -2.1, 2.1].map((value) => ["frequency_penalty", value] as [string, unknown]),
  ...[[], { "1": "5" }, { "1": 101 }].map((value) => ["logit_bias", value] as [string, unknown]),
  ...["1", 1.5, 2 ** 53].map((value) => ["seed", value] as [string, unknown]),
  ...["1", 0, -1, 1.5].map((value) => ["max_tokens", value] as [string, unknown]),
  ...["1", 0, -1, 1.5].map((value) => ["max_completion_tokens", value] as [string, unknown]),
  ...["1", 0, 129, 1.5].map((value) => ["n", value] as [string, unknown]),
  ...[5, [], ["a", "b", "c", "d", "e"]].map((value) => ["stop", value] as [string, unknown]),
  ["stop", ["a", 5], "stop[1]"],
  ["logprobs", "true"],
  ...["1", -1, 21, 1.5].map((value) => ["top_logprobs", value] as [string, unknown]),
  ["response_format", "json_object"],
  ["response_format", {}, "response_format.type"],
  ["response_format", { type: "xml" }, "response_format.type"],
  ["response_format", { type: "json_schema" }, "response_format.json_schema"],
  [
    "response_format",
    { type: "json_schema", json_schema: { schema: {} } },
    "response_format.json_schema.name",
  ],
  [
    "response_format",
    { type: "json_schema", json_schema: { name: "x", schema: "{}" } },
    "response_format.json_schema.schema",
  ],
  ["tools", weather],
  ["tools", ["get_weather"], "tools[0]"],
  ["tools", [weather, { type: "magic" }], "tools[1].type"],
  ["tools", [{ type: "function" }], "tools[0].function"],
  ["tools", invalidTool({}), "tools[0].function.name"],
  ["tools", invalidTool({ name: "no spaces" }), "tools[0].function.name"],
  ["tools", invalidTool({ name: "a".repeat(65) }), "tools[0].function.name"],
  ["tools", invalidTool({ name: "f", parameters: "{}" }), "tools[0].function.parameters"],
  ["tools", invalidTool({ name: "f", strict: "yes" }), "tools[0].function.strict"],
  ["tools", [{ type: "custom", custom: {} }], "tools[0].custom.name"],
  ["tool_choice", "always"],
  ["tool_choice", 1],
  ["tool_choice", { type: "function" }, "tool_choice.function"],
  ["tool_choice", { type: "allowed_tools", allowed_tools: {} }, "tool_choice.allowed_tools.mode"],
  ["parallel_tool_calls", "true"],
  ["functions", []],
  ["function_call", "required"],
  ["user", 5],
  ["safety_identifier", 5],
  ["store", "true"],
  ["metadata", { a: 1 }],
  ["prompt_cache_key", 5],
  ["reasoning_effort", 5],
  ["verbosity", 5],
  ["service_tier", 5],
  ["prompt_cache_retention", 24],
  ["modalities", "text"],
  ["prompt_cache_options", "x"],
  ["audio", "x"],
  ["prediction", "x"],
  ["moderation", "x"],
  ["web_search_options", "x"],
];

await test("the tables above cover every supported parameter", () => {
  const supported = SUPPORTED_PARAMETERS.toSorted();
  assert.deepEqual(Object.keys(valid).toSorted(), supported);
  assert.deepEqual([...new Set(invalid.map(([parameter]) => parameter))].toSorted(), supported);
});

await test("every parameter reaches the provider unchanged, with and without streaming", async () => {
  for (const [parameter, values] of Object.entries(valid)) {
    for (const value of values) {
      for (const stream of parameter === "stream" ? [undefined] : [undefined, true]) {
        const payload = { ...base, ...(stream && { stream }), [parameter]: value };
        const response = await post(payload);
        const text = await response.text();
        assert.equal(response.status, 200, `${parameter}: ${text}`);
        // Comparing the text shows that nothing was added, left out or moved either.
        assert.equal(JSON.stringify(provider.requests.at(-1)!.body), JSON.stringify(payload));
        if (payload.stream) assert.ok(text.endsWith(DONE), parameter);
      }
    }
  }
});

await test("all parameters together reach the provider unchanged", async () => {
  const payload = Object.fromEntries(
    Object.entries(valid).map(([parameter, values]) => [parameter, values[0]]),
  );
  const response = await post(payload);
  assert.ok((await response.text()).endsWith(DONE));
  assert.equal(JSON.stringify(provider.requests.at(-1)!.body), JSON.stringify(payload));
});

await test("invalid types and values are refused, and the error names the place", async () => {
  const before = provider.requests.length;
  for (const [parameter, value, place = parameter] of invalid) {
    const response = await post({ ...base, [parameter]: value });
    const label = `${parameter}: ${JSON.stringify(value)?.slice(0, 80)}`;
    assert.equal(response.status, 400, label);
    const { error } = (await response.json()) as { error: Record<string, string> };
    assert.equal(error.code, "invalid_request", label);
    assert.equal(error.param, place, label);
    assert.ok(error.message!.startsWith(`${place} must be `), error.message);
  }
  assert.equal(provider.requests.length, before);
});

await test("unknown parameters are refused by name", async () => {
  const before = provider.requests.length;
  for (const parameter of ["top_k", "Temperature", "input", "toString", "constructor", ""]) {
    // Also with null, so that no parameter is dropped in silence.
    for (const value of [1, null]) {
      const response = await post({ ...base, [parameter]: value });
      assert.equal(response.status, 400, parameter);
      const { error } = (await response.json()) as { error: Record<string, string> };
      assert.equal(error.message, `Unsupported parameter: ${parameter}`);
      assert.equal(error.param, parameter);
    }
  }
  assert.equal(provider.requests.length, before);
});

await test("parameters change neither authentication nor the choice of the workspace", async () => {
  const payload = {
    ...base,
    tools: [weather],
    user: b.workspace.id,
    metadata: { workspaceId: "b" },
  };
  for (const [caller, secret] of [
    [a, secrets[0]],
    [b, secrets[1]],
  ] as const) {
    assert.equal((await post(payload, caller.headers)).status, 200);
    assert.equal(provider.requests.at(-1)!.headers.authorization, `Bearer ${secret}`);
  }
  // Without a key, the answer does not even tell whether the parameters are valid.
  const before = provider.requests.length;
  for (const parameters of [{}, { temperature: 99 }, { top_k: 1 }]) {
    assert.equal((await post({ ...payload, ...parameters }, {})).status, 401);
  }
  assert.equal(provider.requests.length, before);
});

// Runs even after a failed test.
await close();
provider.close();
