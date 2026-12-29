import type { ValueCache } from "../../shared/schema/valueCache";

/**
 * The isolate's cache of values the schema builds from whole tables (shared/schema/
 * valueCache.ts), kept per CACHE_VERSION like the reference rows (referenceCache.ts), so both
 * let go of old data with the edge cache. The schema asks it for a fixed set of keys (each
 * reference index per language, each kind of breed list), so it stays small without a bound.
 */
let current: { version: string; cache: Map<string, unknown> } | null = null;

/** The isolate's value cache for `version`; a new version starts empty. */
export function valueCacheFor(version: string): ValueCache {
  if (current?.version !== version) current = { version, cache: new Map() };
  return current.cache;
}
