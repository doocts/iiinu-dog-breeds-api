/**
 * Values no caller can change. The snapshot (snapshot.ts) is shared by every request a runtime
 * serves while its data version lasts, so whatever one request does with what it was handed
 * must not change what the next one reads.
 */

/**
 * Freezes every array and object reachable from `value`, through maps too, so that no request
 * can change what the next one reads. Maps must be frozenMap, and there must be no Set: their
 * methods ignore Object.freeze, so a plain one throws here rather than stay writable. What
 * `seen` holds is taken as frozen already and not walked.
 */
export const deepFreeze = (value: unknown, seen = new Set<unknown>()): void => {
  if (typeof value !== "object" || value === null || seen.has(value)) return;
  if (value instanceof Set || (value instanceof Map && !(value instanceof FrozenMap)))
    throw new TypeError("A cached value holds a plain Map or Set: build it with frozenMap");
  seen.add(value);
  const children = value instanceof Map ? value.values() : Object.values(value);
  for (const child of children) deepFreeze(child, seen);
  if (!(value instanceof Map)) Object.freeze(value);
};

/**
 * A Map no caller can change: the snapshot's indexes are handed to every later request, so
 * `set`, `delete` and `clear` throw, like writing to a frozen object in strict mode.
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
