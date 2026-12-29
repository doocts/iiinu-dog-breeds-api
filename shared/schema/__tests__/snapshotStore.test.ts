import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Snapshot } from "../snapshot";
import { createSnapshotStore, MAX_LOADS } from "../snapshotStore";

const snapshot = (name: string) => ({ name }) as unknown as Snapshot;

/** A load that ends after `ms`, with `value` or, when it is an Error, failing with it. */
const loadAfter = (ms: number, value: Snapshot | Error) =>
  vi.fn(
    () =>
      new Promise<Snapshot>((resolve, reject) =>
        setTimeout(() => (value instanceof Error ? reject(value) : resolve(value)), ms),
      ),
  );

/** A load that never ends, as one whose request was cancelled. */
const neverEnds = () => vi.fn(() => new Promise<Snapshot>(() => {}));

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

/** Settles every result, so that a rejection is seen as one, not as unhandled. */
const settle = (results: Promise<Snapshot>[]) =>
  results.map((result) =>
    result.then(
      (value) => ({ value }),
      (error: Error) => ({ error: error.message }),
    ),
  );

describe.each([true, false])("a snapshot store sharing loads: %s", (shareLoads) => {
  it("keeps the snapshot of a version and does not load it again", async () => {
    const store = createSnapshotStore({ shareLoads });
    const load = loadAfter(100, snapshot("one"));
    const first = store.get("1", load);
    await vi.advanceTimersByTimeAsync(100);
    expect(await first).toEqual({ name: "one" });
    expect(await store.get("1", load)).toEqual({ name: "one" });
    expect(load).toHaveBeenCalledTimes(1);
  });

  it("loads the snapshot of a new version in place of the old", async () => {
    const store = createSnapshotStore({ shareLoads });
    const old = store.get("1", loadAfter(10, snapshot("old")));
    await vi.advanceTimersByTimeAsync(10);
    await old;
    const current = store.get("2", loadAfter(10, snapshot("new")));
    await vi.advanceTimersByTimeAsync(10);
    expect(await current).toEqual({ name: "new" });
    const again = loadAfter(10, snapshot("again"));
    expect(await store.get("2", again)).toEqual({ name: "new" });
    expect(again).not.toHaveBeenCalled();
  });

  it("does not keep a failed load: the requests that wait for it load again", async () => {
    const store = createSnapshotStore({ shareLoads });
    const failing = loadAfter(100, new Error("D1 down"));
    const first = settle([store.get("1", failing)]);
    const retry = loadAfter(100, snapshot("one"));
    const waiting = settle([1, 2, 3].map(() => store.get("1", retry)));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await Promise.all(first)).toEqual([{ error: "D1 down" }]);
    const waited = await Promise.all(waiting);
    // Sharing, the waiters share the failed load; not sharing, they load again themselves.
    expect(waited).toEqual(
      shareLoads
        ? [{ error: "D1 down" }, { error: "D1 down" }, { error: "D1 down" }]
        : [{ value: { name: "one" } }, { value: { name: "one" } }, { value: { name: "one" } }],
    );
    const later = settle([store.get("1", retry)]);
    await vi.advanceTimersByTimeAsync(100);
    expect(await Promise.all(later)).toEqual([{ value: { name: "one" } }]);
  });
});

describe("a snapshot store that does not share loads", () => {
  it("loads once for many requests that start together, when the load is quick", async () => {
    const store = createSnapshotStore({ shareLoads: false });
    const load = loadAfter(300, snapshot("one"));
    const results = settle(Array.from({ length: 20 }, () => store.get("1", load)));
    await vi.advanceTimersByTimeAsync(1_000);
    expect(new Set((await Promise.all(results)).map((result) => JSON.stringify(result)))).toEqual(
      new Set([JSON.stringify({ value: { name: "one" } })]),
    );
    expect(load).toHaveBeenCalledTimes(1);
  });

  it(`never runs more than ${MAX_LOADS} loads at once, however slow they are`, async () => {
    const store = createSnapshotStore({ shareLoads: false });
    const load = loadAfter(8_000, snapshot("one"));
    const results = settle(Array.from({ length: 20 }, () => store.get("1", load)));
    await vi.advanceTimersByTimeAsync(7_000);
    expect(load.mock.calls.length).toBeLessThanOrEqual(MAX_LOADS);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(load.mock.calls.length).toBeLessThanOrEqual(MAX_LOADS);
    expect((await Promise.all(results)).every((result) => "value" in result)).toBe(true);
  });

  it("answers the others when the first load never ends", async () => {
    const store = createSnapshotStore({ shareLoads: false });
    void store.get("1", neverEnds());
    const load = loadAfter(100, snapshot("one"));
    const results = settle([1, 2, 3].map(() => store.get("1", load)));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await Promise.all(results)).toEqual([
      { value: { name: "one" } },
      { value: { name: "one" } },
      { value: { name: "one" } },
    ]);
    expect(load).toHaveBeenCalledTimes(1);
  });
});
