/**
 * The reference data (attribute values and diseases with their texts) for one language, read
 * whole and joined in memory. Each part is read on first use, with the same arguments every
 * time, so that the Worker's reference cache (worker/src/referenceCache.ts) answers it from
 * memory after the first read in an isolate. The cache hands out the same frozen rows each
 * time; the indexes built from them are kept with them, so an isolate builds each once.
 */
import type { PrismaClient } from "@prisma/client";
import { ATTRIBUTE_KINDS, type AttributeKindName } from "../registry/attributes";
import type { LocaleCode } from "../registry/locales";
import { once } from "./once";

type AttributeRow = Awaited<ReturnType<PrismaClient["attribute"]["findMany"]>>[number];
type AttributeTranslationRow = Awaited<
  ReturnType<PrismaClient["attributeTranslation"]["findMany"]>
>[number];
type DiseaseRow = Awaited<ReturnType<PrismaClient["disease"]["findMany"]>>[number];
type DiseaseTranslationRow = Awaited<
  ReturnType<PrismaClient["diseaseTranslation"]["findMany"]>
>[number];

/** An attribute value with its text in one language. */
export type AttributeEntry = Readonly<{
  kind: AttributeKindName;
  slug: string;
  parentSlug: string | null;
  /** The place in the kind's values file, from 0. */
  position: number;
  hexCodes: readonly string[];
  isoCode: string | null;
  countryKind: string | null;
  name: string;
  description: string | null;
  reading: string | null;
  indexHeading: string | null;
  sortOrder: number;
  isFallback: boolean;
}>;

/** The values of one kind, in `position` order, and the ways to look them up. */
export type AttributeKindIndex = Readonly<{
  values: readonly AttributeEntry[];
  bySlug: ReadonlyMap<string, AttributeEntry>;
  /** The children of each value, by its slug, in `position` order. Empty for kinds without a tree. */
  childrenOf: ReadonlyMap<string, readonly AttributeEntry[]>;
}>;

export type AttributeIndex = ReadonlyMap<AttributeKindName, AttributeKindIndex>;

export type DiseaseSource = Readonly<{ url: string; title: string; publisher: string }>;

export type DiseaseEntry = Readonly<{
  slug: string;
  position: number;
  name: string;
  reading: string | null;
  indexHeading: string;
  sortOrder: number;
  description: string | null;
  /** The language's own source, or null when it cites none (always null in a fallback row). */
  source: DiseaseSource | null;
  isFallback: boolean;
}>;

export type DiseaseIndex = Readonly<{
  values: readonly DiseaseEntry[];
  bySlug: ReadonlyMap<string, DiseaseEntry>;
}>;

/** The reference data in one language. Each part is read when first asked for. */
export type Reference = Readonly<{
  locale: LocaleCode;
  attributes: () => Promise<AttributeIndex>;
  diseases: () => Promise<DiseaseIndex>;
}>;

/** Caches a value built from one or two row arrays for as long as those arrays live. */
const memoizeByRows = <First extends object, Second extends object, Value>(
  build: (first: First, second: Second) => Value,
) => {
  const built = new WeakMap<First, WeakMap<Second, Value>>();
  return (first: First, second: Second): Value => {
    let inner = built.get(first);
    if (!inner) {
      inner = new WeakMap();
      built.set(first, inner);
    }
    let value = inner.get(second);
    if (value === undefined) {
      value = build(first, second);
      inner.set(second, value);
    }
    return value;
  };
};

const indexAttributes = memoizeByRows(
  (
    rows: readonly AttributeRow[],
    translations: readonly AttributeTranslationRow[],
  ): AttributeIndex => {
    const textOf = new Map(translations.map((text) => [`${text.kind}:${text.slug}`, text]));
    const index = new Map<AttributeKindName, AttributeKindIndex>();
    for (const { kind } of ATTRIBUTE_KINDS) {
      const values: AttributeEntry[] = [];
      for (const row of rows) {
        if (row.kind !== kind) continue;
        const text = textOf.get(`${kind}:${row.slug}`);
        // Every value has a row in every language; a missing one is a broken load.
        if (!text) throw new Error(`${kind}/${row.slug} has no text in this language`);
        values.push(
          Object.freeze({
            kind,
            slug: row.slug,
            parentSlug: row.parentSlug,
            position: row.position,
            hexCodes: row.hexCodes === null ? [] : (JSON.parse(row.hexCodes) as string[]),
            isoCode: row.isoCode,
            countryKind: row.countryKind,
            name: text.name,
            description: text.description,
            reading: text.reading,
            indexHeading: text.indexHeading,
            sortOrder: text.sortOrder,
            isFallback: text.isFallback,
          }),
        );
      }
      values.sort((left, right) => left.position - right.position);
      const childrenOf = new Map<string, AttributeEntry[]>();
      for (const value of values) {
        if (value.parentSlug === null) continue;
        const siblings = childrenOf.get(value.parentSlug);
        if (siblings) siblings.push(value);
        else childrenOf.set(value.parentSlug, [value]);
      }
      index.set(kind, {
        values,
        bySlug: new Map(values.map((value) => [value.slug, value])),
        childrenOf,
      });
    }
    return index;
  },
);

const indexDiseases = memoizeByRows(
  (rows: readonly DiseaseRow[], translations: readonly DiseaseTranslationRow[]): DiseaseIndex => {
    const textOf = new Map(translations.map((text) => [text.diseaseSlug, text]));
    const values = rows
      .map((row): DiseaseEntry => {
        const text = textOf.get(row.slug);
        if (!text) throw new Error(`Disease ${row.slug} has no text in this language`);
        const { sourceUrl, sourceTitle, sourcePublisher } = text;
        return Object.freeze({
          slug: row.slug,
          position: row.position,
          name: text.name,
          reading: text.reading,
          indexHeading: text.indexHeading,
          sortOrder: text.sortOrder,
          description: text.description,
          source:
            sourceUrl !== null && sourceTitle !== null && sourcePublisher !== null
              ? Object.freeze({ url: sourceUrl, title: sourceTitle, publisher: sourcePublisher })
              : null,
          isFallback: text.isFallback,
        });
      })
      .sort((left, right) => left.position - right.position);
    return { values, bySlug: new Map(values.map((value) => [value.slug, value])) };
  },
);

/**
 * A loader of each language's reference data for one request. The rows that do not depend on
 * the language are read once for all languages.
 */
export const createReferenceLoader = (
  prisma: PrismaClient,
): ((locale: LocaleCode) => Reference) => {
  const attributeRows = once(() => prisma.attribute.findMany({ orderBy: { position: "asc" } }));
  const diseaseRows = once(() => prisma.disease.findMany({ orderBy: { position: "asc" } }));
  const references = new Map<LocaleCode, Reference>();
  return (locale) => {
    let reference = references.get(locale);
    if (!reference) {
      reference = Object.freeze({
        locale,
        attributes: once(async () => {
          const [rows, translations] = await Promise.all([
            attributeRows(),
            prisma.attributeTranslation.findMany({ where: { locale } }),
          ]);
          return indexAttributes(rows, translations);
        }),
        diseases: once(async () => {
          const [rows, translations] = await Promise.all([
            diseaseRows(),
            prisma.diseaseTranslation.findMany({ where: { locale } }),
          ]);
          return indexDiseases(rows, translations);
        }),
      });
      references.set(locale, reference);
    }
    return reference;
  };
};

/** The reference data in one language, read through a loader of its own. */
export const loadReference = (prisma: PrismaClient, locale: LocaleCode): Reference =>
  createReferenceLoader(prisma)(locale);
