/** Far above any real event. Protects the memory if an event never ends. */
const MAX_EVENT_BYTES = 4 * 1024 * 1024;

/**
 * Cuts a byte stream into complete Server-Sent Events without changing a byte.
 * The network can split an event anywhere, even inside a character.
 */
export class EventSplitter {
  #rest: Buffer = Buffer.alloc(0);

  /** Returns the events that are complete now, each with the empty line that ends it. */
  push(chunk: Uint8Array): Buffer[] {
    const data = Buffer.concat([this.#rest, chunk]);
    const events: Buffer[] = [];
    let start = 0;
    // An empty line can begin in the old data and end in the new.
    let search = Math.max(0, this.#rest.length - 2);
    for (;;) {
      const newline = data.indexOf("\n", search);
      if (newline === -1) break;
      search = newline + 1;
      const end = data[search] === 0x0d ? search + 1 : search;
      if (data[end] !== 0x0a) continue;
      events.push(data.subarray(start, end + 1));
      start = search = end + 1;
    }
    this.#rest = data.subarray(start);
    if (this.#rest.length > MAX_EVENT_BYTES) throw new Error("An event is too long");
    return events;
  }

  /** What is left when the stream ends. It is not a complete event. */
  get rest(): Buffer {
    return this.#rest;
  }
}

export const isDone = (event: Buffer) =>
  /^data: ?\[DONE\]\s*$/.test(event.toString("latin1", 0, 20)) && event.length <= 20;

/** Whether the event reports a failure. Text that the model wrote never looks like this. */
export function isError(event: Buffer): boolean {
  // Checks the start first, so that normal events are not parsed.
  const start = event.toString("latin1", 0, 200);
  if (/^event: ?error\s/.test(start)) return true;
  if (!/^data: ?\{\s*"error"/.test(start)) return false;
  try {
    const data = JSON.parse(event.toString("utf8").replace(/^data: ?/, "")) as { error?: unknown };
    return Boolean(data.error);
  } catch {
    return true;
  }
}
