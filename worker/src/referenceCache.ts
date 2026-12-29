import { Prisma } from "@prisma/client";

/**
 * Keeps the reference tables (the attributes, diseases and kennel clubs, their translations,
 * and the language and field lists) in the isolate's memory. Many queries read several of
 * them at once, so right after a release empties the edge cache, a handful of requests could
 * exceed D1's per-database limit; with this, each isolate reads each table about once.
 *
 * The rows are kept per CACHE_VERSION, the data version the edge cache is keyed by, so both
 * caches let go of old data at the same moment: a release that changes the data deploys a new
 * version. Breed and the tables keyed by breed are not cached: their reads carry filters and
 * breed slugs without bound, so each would be an entry of its own and the cache would fill
 * with them, and the breed texts, once per language, run to megabytes.
 */

/** Distinct reads kept; the API asks the reference tables in a few dozen shapes in all. */
const MAX_ENTRIES = 500;

const REFERENCE_MODELS: ReadonlySet<string> = new Set([
  "Locale",
  "AttributeKind",
  "BreedField",
  "Attribute",
  "AttributeTranslation",
  "Disease",
  "DiseaseTranslation",
  "KennelClub",
  "KennelClubTranslation",
  "KennelClubGroup",
  "KennelClubGroupTranslation",
]);

/**
 * Finished rows only. Concurrent misses each read D1: a promise must not cross requests on
 * Workers, since it settles only in the request that created it, and a request awaiting
 * another request's read fails once that request ends.
 */
export type ReferenceCache = Map<string, unknown>;

export function createReferenceCache(): ReferenceCache {
  return new Map();
}

let current: { version: string; cache: ReferenceCache } | null = null;

/** The isolate's cache for `version`; a new version starts empty and the old rows are let go. */
export function referenceCacheFor(version: string): ReferenceCache {
  if (current?.version !== version) current = { version, cache: createReferenceCache() };
  return current.cache;
}

/** Freezes a value and everything in it, so that no reader can change what others share. */
function deepFreeze<T>(value: T): T {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const inner of Object.values(value)) deepFreeze(inner);
  }
  return value;
}

/**
 * Answers a findMany on a reference table from `cache` once a read of the same shape has
 * finished, and otherwise reads it with `query`. The rows are frozen and shared; each caller
 * gets a list of its own, so sorting or splicing it cannot change another request's rows. A
 * failed read leaves nothing behind.
 */
export async function cachedFindMany<Rows>(
  cache: ReferenceCache,
  model: string,
  args: unknown,
  query: () => Promise<Rows>,
): Promise<Rows> {
  if (!REFERENCE_MODELS.has(model)) return query();
  const key = `${model}:${JSON.stringify(args)}`;
  const copy = (rows: Rows) => (Array.isArray(rows) ? (rows.slice() as Rows) : rows);
  if (cache.has(key)) return copy(cache.get(key) as Rows);
  const rows = await query();
  // Not the array itself: Prisma writes each row back into the array an extension returns.
  if (Array.isArray(rows)) for (const row of rows) deepFreeze(row);
  if (cache.size < MAX_ENTRIES) cache.set(key, rows);
  return copy(rows);
}

/** A Prisma extension that sends every findMany through cachedFindMany. */
export const referenceCacheExtension = (cache: ReferenceCache) =>
  Prisma.defineExtension({
    name: "referenceCache",
    query: {
      $allModels: {
        findMany({ model, args, query }) {
          return cachedFindMany(cache, model, args, () => query(args)) as ReturnType<typeof query>;
        },
      },
    },
  });
