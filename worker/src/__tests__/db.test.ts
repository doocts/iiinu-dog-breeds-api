import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { d1ReadTables } from "../db";

const OVERLOADED = new Error("D1_ERROR: D1 DB is overloaded. Requests queued for too long.");

/** A D1 binding whose batches answer from `script`, one entry per batch. */
const scriptedDb = (script: Array<Error | Record<string, unknown>[][]>) => {
  const batch = vi.fn(async (statements: string[]) => {
    const next = script.shift();
    if (next instanceof Error || next === undefined) throw next ?? new Error("no more batches");
    expect(next).toHaveLength(statements.length);
    return next.map((results) => ({ results }));
  });
  const db = {
    withSession: () => ({ prepare: (sql: string) => sql, batch }),
  } as unknown as D1Database;
  return { db, batch };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("d1ReadTables", () => {
  it("sends the batch again when D1 is overloaded, and answers its rows", async () => {
    const { db, batch } = scriptedDb([OVERLOADED, [[{ slug: "akita" }], []]]);
    const read = d1ReadTables(db)(["SELECT 1", "SELECT 2"]);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await read).toEqual([[{ slug: "akita" }], []]);
    expect(batch).toHaveBeenCalledTimes(2);
  });

  it("fails at once on any other error", async () => {
    const { db, batch } = scriptedDb([new Error("D1_ERROR: no such table: Breed"), [[]]]);
    const read = d1ReadTables(db)(["SELECT 1"]).catch((error: Error) => error.message);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(await read).toMatch(/no such table/);
    expect(batch).toHaveBeenCalledTimes(1);
  });
});
