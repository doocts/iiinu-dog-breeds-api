/**
 * Values built from whole tables (the reference indexes, every value's breeds) that outlive a
 * request where the runtime keeps them: the Worker keeps one cache per isolate and data
 * version (worker/src/valueCache.ts), so a release lets go of them with the edge cache. Node
 * keeps none, so each request builds its own. Values change only with a data release, so a
 * cached one is never stale while its version lasts.
 */
import { once } from "./once";

/**
 * Holds finished values only, never a promise: on Workers a promise settles only in the request
 * that created it. Values must not be changed once stored: every later request reads them.
 */
export type ValueCache = Readonly<{
  get: (key: string) => unknown;
  set: (key: string, value: unknown) => void;
}>;

/**
 * A read that is sent once per request, and not at all while `cache` holds its value. Requests
 * that miss at the same time each build the value; the last to finish stores it.
 */
export const cachedOnce = <T>(
  cache: ValueCache | undefined,
  key: string,
  build: () => Promise<T>,
): (() => Promise<T>) =>
  once(async () => {
    const hit = cache?.get(key);
    if (hit !== undefined) return hit as T;
    const value = await build();
    cache?.set(key, value);
    return value;
  });
