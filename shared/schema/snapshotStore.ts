/**
 * Keeps the snapshot (snapshot.ts) a runtime serves: one per data version, held for as long as
 * the runtime lives. On the Worker the version is CACHE_VERSION, which a deploy sets from the
 * data and the code, so an isolate lets go of the old data with the edge cache; on Node it is
 * fixed for the process, which a reload of the database restarts.
 */
import type { Snapshot } from "./snapshot";

/**
 * The most loads that run at once when loads are not shared. Each holds the raw rows and a
 * whole build, about 25 MB today, and an isolate has 128 MB.
 */
export const MAX_LOADS = 2;

/** How often a request waiting for another request's load looks for the snapshot. */
const POLL_MS = 25;

/** How long a request waits for another request's load before it may start one of its own. */
const WAIT_BEFORE_LOADING_MS = 1_000;

/**
 * How long a load counts as running. A load whose request was cancelled never ends, and must
 * not hold its place for ever; a load that ends does so within D1's retries (d1Retry.ts).
 */
const LOAD_EXPIRES_MS = 20_000;

export type SnapshotStore = Readonly<{
  /** The snapshot of `version`, loaded with `load` when the store holds none. */
  get: (version: string, load: () => Promise<Snapshot>) => Promise<Snapshot>;
}>;

export type SnapshotStoreOptions = Readonly<{
  /**
   * Whether a request that finds a load running waits on that load's promise. Not on Workers:
   * there a promise settles only in the request that created it, so a request waiting on another
   * request's load fails once that request ends. Instead a request there waits on its own timer
   * until the snapshot is kept, and loads it itself when no load is running, or when it has
   * waited WAIT_BEFORE_LOADING_MS and fewer than MAX_LOADS are.
   */
  shareLoads: boolean;
}>;

export const createSnapshotStore = ({ shareLoads }: SnapshotStoreOptions): SnapshotStore => {
  let current: { version: string; snapshot: Snapshot } | null = null;
  let shared: { version: string; promise: Promise<Snapshot> } | null = null;
  /** When each running load (not shared) started. */
  const running = new Set<{ startedAt: number }>();

  const runningLoads = () => {
    for (const entry of running)
      if (Date.now() - entry.startedAt > LOAD_EXPIRES_MS) running.delete(entry);
    return running.size;
  };

  const start = (version: string, load: () => Promise<Snapshot>) =>
    load().then((snapshot) => {
      if (current?.version !== version) current = { version, snapshot };
      return current.snapshot;
    });

  const startCounted = (version: string, load: () => Promise<Snapshot>) => {
    const entry = { startedAt: Date.now() };
    running.add(entry);
    const promise = start(version, load);
    // A failed load is not kept: it only gives up its place.
    const done = () => running.delete(entry);
    promise.then(done, done);
    return promise;
  };

  const waitThenLoad = (version: string, load: () => Promise<Snapshot>) =>
    new Promise<Snapshot>((resolve, reject) => {
      const waitingSince = Date.now();
      const look = () => {
        if (current?.version === version) return resolve(current.snapshot);
        const loads = runningLoads();
        const waited = Date.now() - waitingSince >= WAIT_BEFORE_LOADING_MS;
        if (loads === 0 || (waited && loads < MAX_LOADS))
          return startCounted(version, load).then(resolve, reject);
        setTimeout(look, POLL_MS);
      };
      setTimeout(look, POLL_MS);
    });

  return {
    get: (version, load) => {
      if (current?.version === version) return Promise.resolve(current.snapshot);
      if (!shareLoads)
        return runningLoads() === 0 ? startCounted(version, load) : waitThenLoad(version, load);
      if (shared?.version === version) return shared.promise;
      const promise = start(version, load);
      shared = { version, promise };
      // A failed load is not kept: the next request tries again.
      const done = () => {
        if (shared?.promise === promise) shared = null;
      };
      promise.then(done, done);
      return promise;
    },
  };
};
