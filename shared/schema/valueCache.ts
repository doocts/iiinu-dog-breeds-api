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

/**
 * A Map no caller can change: a cached index is handed to every later request on the Worker,
 * so `set`, `delete` and `clear` throw, like writing to a frozen object in strict mode.
 */
class FrozenMap<Key, Value> extends Map<Key, Value> {
  constructor(entries: Iterable<readonly [Key, Value]>) {
    super();
    for (const [key, value] of entries) super.set(key, value);
    Object.freeze(this);
  }

  override set(): this {
    throw new TypeError("A cached map cannot be changed");
  }

  override delete(): boolean {
    throw new TypeError("A cached map cannot be changed");
  }

  override clear(): void {
    throw new TypeError("A cached map cannot be changed");
  }
}

/** A map of these entries that no caller can change. */
export const frozenMap = <Key, Value>(
  entries: Iterable<readonly [Key, Value]>,
): ReadonlyMap<Key, Value> => new FrozenMap(entries);

/** The same list, which no caller can change. */
export const frozenList = <Item>(items: Item[]): readonly Item[] => Object.freeze(items);
