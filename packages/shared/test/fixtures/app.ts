import { setTimeout as delay } from "node:timers/promises";
import { handleShutdown } from "../../src/shutdown.js";

const scenario = process.argv[2];

handleShutdown(
  [
    {
      name: "first",
      close: async () => {
        if (scenario === "stuck") await new Promise(() => {});
        if (scenario === "failing") throw new Error("close failed");
        await delay(500);
      },
    },
    { name: "second", close: () => Promise.resolve(clearInterval(keepRunning)) },
  ],
  { info: console.log, error: (error, message) => console.log(message, String(error)) },
);

const keepRunning = setInterval(() => {}, 1000);
console.log("ready");
