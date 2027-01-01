import type { ChatRequestBody } from "../providers/provider-adapter.js";

export class InvalidRequest extends Error {
  constructor(
    message: string,
    readonly param: string | null = null,
  ) {
    super(message);
  }
}

/** Throws InvalidRequest. The path names the value, for example "tools[0].function.name". */
type Check = (value: unknown, path: string) => void;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const check =
  (isValid: (value: unknown) => boolean, expected: string): Check =>
  (value, path) => {
    if (!isValid(value)) throw new InvalidRequest(`${path} must be ${expected}`, path);
  };

const text = check((value) => typeof value === "string", "a text");
const boolean = check((value) => typeof value === "boolean", "true or false");
const object = check(isObject, "an object");

const number = (min: number, max: number) =>
  check(
    (value) => typeof value === "number" && value >= min && value <= max,
    `a number from ${min} to ${max}`,
  );
const integer = (min: number, max = Number.MAX_SAFE_INTEGER) =>
  check(
    (value) => Number.isSafeInteger(value) && (value as number) >= min && (value as number) <= max,
    max === Number.MAX_SAFE_INTEGER
      ? `a whole number of at least ${min}`
      : `a whole number from ${min} to ${max}`,
  );
const oneOf = (...values: string[]) =>
  check((value) => values.includes(value as string), `one of: ${values.join(", ")}`);

const list =
  (item: Check, min = 0, max = Infinity): Check =>
  (value, path) => {
    const expected = max === Infinity ? `at least ${min}` : `${min} to ${max}`;
    check(
      (value) => Array.isArray(value) && value.length >= min && value.length <= max,
      min === 0 ? "a list" : `a list with ${expected} entries`,
    )(value, path);
    (value as unknown[]).forEach((entry, index) => item(entry, `${path}[${index}]`));
  };

/** Checks these fields and leaves any other to OpenAI. */
const fields =
  (required: Record<string, Check>, optional: Record<string, Check> = {}): Check =>
  (value, path) => {
    object(value, path);
    const given = value as Record<string, unknown>;
    for (const [name, field] of Object.entries(required)) field(given[name], `${path}.${name}`);
    for (const [name, field] of Object.entries(optional)) {
      if (given[name] !== undefined && given[name] !== null) field(given[name], `${path}.${name}`);
    }
  };

/** An object whose "type" decides which field holds the details. */
const byType =
  (types: Record<string, Check | undefined>): Check =>
  (value, path) => {
    object(value, path);
    const given = value as Record<string, unknown>;
    oneOf(...Object.keys(types))(given.type, `${path}.type`);
    const type = given.type as string;
    types[type]?.(given[type], `${path}.${type}`);
  };

const name = check(
  (value) => typeof value === "string" && /^[\w-]{1,64}$/.test(value),
  "1 to 64 letters, digits, underscores or dashes",
);
const functionDefinition = fields(
  { name },
  { description: text, parameters: object, strict: boolean },
);
/** Only for the parts where OpenAI documents no rule for the name. */
const named = fields({ name: text });

const toolChoice: Check = (value, path) => {
  if (typeof value === "string") return oneOf("none", "auto", "required")(value, path);
  byType({
    function: named,
    custom: named,
    allowed_tools: fields({ mode: oneOf("auto", "required"), tools: list(object) }),
  })(value, path);
};
const functionCall: Check = (value, path) =>
  typeof value === "string" ? oneOf("none", "auto")(value, path) : named(value, path);
const stop: Check = (value, path) => {
  if (typeof value !== "string") list(text, 1, 4)(value, path);
};

const model = check(
  (value) => typeof value === "string" && value.trim() !== "" && value.length <= 256,
  "a text of 1 to 256 characters",
);
const role = oneOf("developer", "system", "user", "assistant", "tool", "function");

/**
 * Every parameter that the gateway accepts. The types and limits come from OpenAI's
 * API specification (version 2.3.0, January 2027). Which parameter and value a model
 * supports changes with every model, so OpenAI decides that and the caller gets its
 * explanation.
 */
const PARAMETERS: Record<string, Check> = {
  model,
  messages: list(fields({ role }), 1),
  stream: boolean,
  stream_options: fields({}, { include_usage: boolean, include_obfuscation: boolean }),

  temperature: number(0, 2),
  top_p: number(0, 1),
  presence_penalty: number(-2, 2),
  frequency_penalty: number(-2, 2),
  logit_bias: check(
    (value) =>
      isObject(value) &&
      Object.values(value).every((bias) => typeof bias === "number" && Math.abs(bias) <= 100),
    "an object with numbers from -100 to 100",
  ),
  // OpenAI allows 64 bits. JavaScript would silently change anything above 53 bits.
  seed: check(Number.isSafeInteger, "a whole number of at most 53 bits"),

  max_tokens: integer(1),
  max_completion_tokens: integer(1),
  n: integer(1, 128),
  stop,
  logprobs: boolean,
  top_logprobs: integer(0, 20),
  response_format: byType({
    text: undefined,
    json_object: undefined,
    json_schema: fields({ name }, { description: text, schema: object, strict: boolean }),
  }),

  tools: list(byType({ function: functionDefinition, custom: named })),
  tool_choice: toolChoice,
  parallel_tool_calls: boolean,
  // The older form of tools and tool_choice.
  functions: list(functionDefinition, 1, 128),
  function_call: functionCall,

  user: text,
  safety_identifier: text,
  store: boolean,
  metadata: check(
    (value) => isObject(value) && Object.values(value).every((entry) => typeof entry === "string"),
    "an object with texts as values",
  ),
  prompt_cache_key: text,

  // Only the type, because the allowed values differ between models.
  reasoning_effort: text,
  verbosity: text,
  service_tier: text,
  prompt_cache_retention: text,
  modalities: list(text),
  prompt_cache_options: object,
  audio: object,
  prediction: object,
  moderation: object,
  web_search_options: object,
};

export const SUPPORTED_PARAMETERS = Object.keys(PARAMETERS);

/**
 * Checks a request and returns it as it is. Nothing is changed, added or left out.
 * An optional parameter may also be null. It is passed on, and OpenAI decides.
 */
export function readChatRequest(body: unknown): ChatRequestBody {
  if (!isObject(body)) throw new InvalidRequest("The body must be a JSON object");

  for (const [parameter, value] of Object.entries(body)) {
    // hasOwn, so that a name like "constructor" is not found on every object.
    if (!Object.hasOwn(PARAMETERS, parameter)) {
      const shown = parameter.slice(0, 100);
      throw new InvalidRequest(`Unsupported parameter: ${shown}`, shown);
    }
    if (value !== null) PARAMETERS[parameter]!(value, parameter);
  }
  // The loop has not seen a parameter that is missing or null.
  for (const parameter of ["model", "messages"]) {
    if ((body[parameter] ?? null) === null) PARAMETERS[parameter]!(undefined, parameter);
  }
  return body as ChatRequestBody;
}
