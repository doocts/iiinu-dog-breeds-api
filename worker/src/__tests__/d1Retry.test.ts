import { describe, expect, it, vi } from "vitest";
import { retryOnOverload } from "../d1Retry";

const OVERLOADED = new Error("D1_ERROR: D1 DB is overloaded. Requests queued for too long.");

/** A read that answers from the given script, one entry per attempt, and the waits it saw. */
function scripted(script: Array<Error | string>) {
  const read = vi.fn(async () => {
    const next = script.shift();
    if (next instanceof Error) throw next;
    return next;
  });
  const waits: number[] = [];
  const wait = async (ms: number) => {
    waits.push(ms);
  };
  return { run: () => retryOnOverload(read, wait, () => 0), read, waits };
}

describe("retryOnOverload", () => {
  it("answers a read that succeeds after D1 was overloaded twice", async () => {
    const { run, read } = scripted([OVERLOADED, OVERLOADED, "rows"]);
    await expect(run()).resolves.toBe("rows");
    expect(read).toHaveBeenCalledTimes(3);
  });

  it("waits longer before each retry, so an overloaded D1 can recover", async () => {
    const { run, waits } = scripted([OVERLOADED, OVERLOADED, OVERLOADED, "rows"]);
    await run();
    expect(waits).toEqual([500, 1_500, 3_500]);
  });

  it("gives up after four overloaded attempts and passes the error on", async () => {
    const { run, read } = scripted([OVERLOADED, OVERLOADED, OVERLOADED, OVERLOADED, "rows"]);
    await expect(run()).rejects.toBe(OVERLOADED);
    expect(read).toHaveBeenCalledTimes(4);
  });

  it("does not retry other errors, which would fail the same way again", async () => {
    const noTable = new Error("D1_ERROR: no such table: Breed");
    const { run, read } = scripted([noTable, "rows"]);
    await expect(run()).rejects.toBe(noTable);
    expect(read).toHaveBeenCalledTimes(1);
  });
});
