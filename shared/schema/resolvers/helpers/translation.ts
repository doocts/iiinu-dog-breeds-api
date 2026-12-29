import { FALLBACK_LOCALE, type LocaleCode } from "../../../types/locales";
import { unique } from "./delegates";
import type { RequestContext } from "./relations";
import { requestLoader } from "./requestLoader";

/**
 * Reads the translation tables. Every row the API returns has one translation row per
 * language (the seed fills what a language lacks from English), so a field reads the row of
 * its own language and never falls back here.
 *
 * Nothing here selects a translation through a Prisma relation: Prisma loads a relation with
 * the parent keys in an `IN` list, D1 binds at most 100 values per query, and so a list of a
 * thousand breeds took a dozen queries. The rows are read by language instead, alone or with a
 * short list of keys, and joined in memory.
 */

/** Up to this many keys are read by key; more, and the language's rows are read whole. */
export const MAX_KEYS_PER_QUERY = 50;

/** A breed's translation columns that are small enough to read with every breed. */
const BREED_TRANSLATION_BASE_COLUMNS = ["name", "reading", "sortOrder", "indexHeading"] as const;

export type BreedTranslationRow = {
  breedSlug: string;
  locale: string;
  name: string;
  reading: string | null;
  sortOrder: number;
  indexHeading: string;
} & Partial<Record<string, string | null>>;

const SEPARATOR = "\u0000";
const keyOf = (...parts: string[]): string => parts.join(SEPARATOR);
const partsOf = (key: string): string[] => key.split(SEPARATOR);

/** `{ column: true }` for each column, as Prisma's `select` takes them. */
export const selectOf = (columns: readonly string[]): Record<string, true> =>
  Object.fromEntries(columns.map((column) => [column, true]));

/**
 * Breed translations by (language, breed slug, column). A query names every column some field
 * of the request asked for at once, so a breed's name and history come in one query, and the
 * long texts are read only when a field asks for them.
 */
const breedTranslationLoader = (context: RequestContext) =>
  requestLoader<BreedTranslationRow | null>(
    context,
    "breedTranslation",
    async (keys) => {
      const requests = keys.map((key) => {
        const [locale = "", slug = "", column = ""] = partsOf(key);
        return { key, locale, slug, column };
      });
      const slugs = unique(requests.map(({ slug }) => slug));
      const rows = (await context.prisma.breedTranslation.findMany({
        where: {
          locale: { in: unique(requests.map(({ locale }) => locale)) },
          ...(slugs.length <= MAX_KEYS_PER_QUERY && { breedSlug: { in: slugs } }),
        },
        select: {
          breedSlug: true,
          locale: true,
          ...selectOf([...BREED_TRANSLATION_BASE_COLUMNS, ...requests.map(({ column }) => column)]),
        },
      })) as BreedTranslationRow[];
      const rowsByLocaleAndSlug = new Map(
        rows.map((row) => [keyOf(row.locale, row.breedSlug), row]),
      );
      return new Map(
        requests.map(({ key, locale, slug }) => [
          key,
          rowsByLocaleAndSlug.get(keyOf(locale, slug)) ?? null,
        ]),
      );
    },
    () => null,
  );

/** A breed as the resolvers pass it on: list rows carry the translation they were read with. */
type BreedRow = { slug: string; locale?: LocaleCode; translation?: unknown };

/** One column of a breed's translation in the breed row's language. */
export const breedTranslationValue = async (
  context: RequestContext,
  breed: BreedRow,
  column: string,
): Promise<string | number | null> => {
  const prefetched = breed.translation as Record<string, string | number | null> | undefined;
  if (prefetched && column in prefetched) return prefetched[column] ?? null;
  const row = await breedTranslationLoader(context).load(
    keyOf(breed.locale ?? FALLBACK_LOCALE, breed.slug, column),
  );
  return (row?.[column] as string | number | null | undefined) ?? null;
};

/** A breed's translation in `locale` with the base columns and `columns`, or null. */
export const loadBreedTranslation = async (
  context: RequestContext,
  slug: string,
  locale: LocaleCode,
  columns: readonly string[],
): Promise<BreedTranslationRow | null> => {
  const rows = await breedTranslationLoader(context).loadMany(
    unique([...BREED_TRANSLATION_BASE_COLUMNS, ...columns]).map((column) =>
      keyOf(locale, slug, column),
    ),
  );
  const found = rows.filter((row): row is BreedTranslationRow => {
    if (row instanceof Error) throw row;
    return row !== null;
  });
  return found.length > 0 ? Object.assign({}, ...found) : null;
};

/** The name of each breed alias in a language, by (language, alias id); no row, no name. */
const aliasNameLoader = (context: RequestContext) =>
  requestLoader<string | null>(
    context,
    "breedAliasTranslation",
    async (keys) => {
      const requests = keys.map((key) => {
        const [locale = "", aliasId = ""] = partsOf(key);
        return { key, locale, aliasId: Number(aliasId) };
      });
      const aliasIds = unique(requests.map(({ aliasId }) => aliasId));
      const rows = await context.prisma.breedAliasTranslation.findMany({
        where: {
          locale: { in: unique(requests.map(({ locale }) => locale)) },
          ...(aliasIds.length <= MAX_KEYS_PER_QUERY && { aliasId: { in: aliasIds } }),
        },
        select: { aliasId: true, locale: true, name: true },
      });
      return new Map(rows.map((row) => [keyOf(row.locale, String(row.aliasId)), row.name]));
    },
    () => null,
  );

export const aliasNameOf = (
  context: RequestContext,
  aliasId: number,
  locale: LocaleCode,
): Promise<string | null> => aliasNameLoader(context).load(keyOf(locale, String(aliasId)));

/**
 * The model name the shared Translation table files a master's or kennel club's rows under:
 * the Prisma model, `size` → `Size`, as the seed writes it.
 */
export const translationModelOf = (singular: string): string =>
  singular.charAt(0).toUpperCase() + singular.slice(1);

export type SharedTranslationRow = {
  name: string;
  description: string | null;
  reading: string | null;
  sortOrder: number;
  indexHeading: string;
};

/**
 * The shared Translation table in one language, by model and slug, read whole: a few hundred
 * short rows, which the Worker keeps in memory (referenceCache.ts). One read serves every
 * master and kennel club of a request, however many of them it lists.
 */
const sharedTranslationsLoader = (context: RequestContext) =>
  requestLoader<Map<string, SharedTranslationRow>>(
    context,
    "translation",
    async (locales) =>
      new Map(
        await Promise.all(
          locales.map(async (locale) => {
            const rows = await context.prisma.translation.findMany({ where: { locale } });
            return [locale, new Map(rows.map((row) => [keyOf(row.model, row.slug), row]))] as const;
          }),
        ),
      ),
    () => new Map(),
  );

/** A master's or kennel club's translation in `locale`, or null. */
export const sharedTranslationOf = async (
  context: RequestContext,
  model: string,
  slug: string,
  locale: LocaleCode,
): Promise<SharedTranslationRow | null> =>
  (await sharedTranslationsLoader(context).load(locale)).get(keyOf(model, slug)) ?? null;

export type DiseaseTranslationRow = SharedTranslationRow & {
  sourceUrl: string | null;
  sourceTitle: string | null;
  sourceSiteName: string | null;
};

/** The disease translations in one language, by slug, read whole like the shared ones. */
const diseaseTranslationsLoader = (context: RequestContext) =>
  requestLoader<Map<string, DiseaseTranslationRow>>(
    context,
    "diseaseTranslation",
    async (locales) =>
      new Map(
        await Promise.all(
          locales.map(async (locale) => {
            const rows = await context.prisma.diseaseTranslation.findMany({ where: { locale } });
            return [locale, new Map(rows.map((row) => [row.diseaseSlug, row]))] as const;
          }),
        ),
      ),
    () => new Map(),
  );

/** A disease's translation in `locale`, or null. */
export const diseaseTranslationOf = async (
  context: RequestContext,
  slug: string,
  locale: LocaleCode,
): Promise<DiseaseTranslationRow | null> =>
  (await diseaseTranslationsLoader(context).load(locale)).get(slug) ?? null;
