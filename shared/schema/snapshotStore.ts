/**
 * Keeps the snapshot (snapshot.ts) a runtime serves: one per data version, held for as long as
 * the runtime lives. On the Worker the version is CACHE_VERSION, which a deploy sets from the
 * data and the code, so an isolate lets go of the old data with the edge cache; on Node it is
 * fixed for the process, which a reload of the database restarts.
 */
import type { Snapshot } from "./snapshot";

export type SnapshotStore = Readonly<{
  /** The snapshot of `version`, loaded with `load` when the store holds none. */
  get: (version: string, load: () => Promise<Snapshot>) => Promise<Snapshot>;
}>;

export type SnapshotStoreOptions = Readonly<{
  /**
   * Whether a request that finds no snapshot waits on a load another request started. Not on
   * Workers: there a promise settles only in the request that created it, so a request waiting
   * on another request's load fails once that request ends; each loads its own instead, and the
   * first to finish is kept.
   */
  shareLoads: boolean;
}>;

export const createSnapshotStore = ({ shareLoads }: SnapshotStoreOptions): SnapshotStore => {
  let current: { version: string; snapshot: Snapshot } | null = null;
  let loading: { version: string; promise: Promise<Snapshot> } | null = null;
  return {
    get: (version, load) => {
      if (current?.version === version) return Promise.resolve(current.snapshot);
      if (shareLoads && loading?.version === version) return loading.promise;
      const promise = load().then((snapshot) => {
        if (current?.version !== version) current = { version, snapshot };
        return current.snapshot;
      });
      if (shareLoads) {
        loading = { version, promise };
        // A failed load is not kept: the next request tries again.
        const done = () => {
          if (loading?.promise === promise) loading = null;
        };
        promise.then(done, done);
      }
      return promise;
    },
  };
};
