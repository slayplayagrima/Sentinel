// Loaded before the application, so that the real server process talks to the test's
// provider. The application has no setting for this, and that is on purpose.
const target = process.env.TEST_PROVIDER_URL!;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) =>
  realFetch((input as string).replace("https://api.openai.com/v1", target), init);
