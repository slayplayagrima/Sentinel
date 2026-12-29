import { setTimeout as delay } from "node:timers/promises";
import { handleShutdown } from "../../src/shutdown.js";

const scenario = process.argv[2] ?? "normal";

handleShutdown(
  [
    {
      name: "first",
      close: async () => {
        // Nothing else keeps the process alive now, except the deadline itself.
        if (scenario === "stuck-alone") clearInterval(keepRunning);
        if (scenario.startsWith("stuck")) await new Promise(() => {});
        if (scenario === "failing") throw new Error("close failed");
        await delay(500);
      },
    },
    {
      name: "second",
      close: () => {
        // "leftover" keeps the interval, like a connection that nobody closed.
        if (scenario !== "leftover") clearInterval(keepRunning);
        return Promise.resolve();
      },
    },
  ],
  { info: console.log, error: (error, message) => console.log(message, String(error)) },
);

const keepRunning = setInterval(() => {}, 1000);
console.log("ready");
