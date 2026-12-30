/**
 * The whole dataset in memory, indexed for the resolvers, which then answer from memory without
 * any I/O. The rows come from the dataset (shared/dataset/rows.ts), which changes only with a
 * deploy, so a runtime builds one snapshot the first time a request needs it and every later
 * request shares it (shared/http/graphqlApp.ts).
 *
 * Everything reachable from a snapshot is frozen: every later request reads the same objects.
 * The views that depend on a language (the reference indexes and the breed list) and the breeds
 * of each value are built from the rows the first time a request asks for them, and kept.
 */
import type { SearchText } from "../collation";
import type { Dataset } from "../dataset/rows";
import { type AttributeKindName, BREED_FIELDS } from "../registry/attributes";
import { LOCALES, type LocaleCode } from "../registry/locales";
import {
  type BreedListEntry,
  type BreedListIndex,
  indexBreedList,
  orderedBreeds,
  orderKey,
  searchTextsOf,
} from "./breedList";
import { deepFreeze, frozenList, frozenMap } from "./frozen";
import type { NodeValue } from "./module";
import {
  indexAttributes,
  indexDiseases,
  indexKennelClubGroups,
  indexKennelClubs,
  type Reference,
} from "./reference";

export type LocaleRow = Readonly<{
  code: string;
  tag: string;
  position: number;
  endonym: string;
  imageViewSide: string;
  imageViewFront: string;
  imageAltTemplate: string;
}>;

/** The values of a breed that do not depend on the language. */
export type BreedRow = Readonly<{
  slug: string;
  heightMin: number | null;
  heightMax: number | null;
  weightMin: number | null;
  weightMax: number | null;
  lifeExpectancy: number | null;
  /** The day these values last changed, as YYYY-MM-DD. */
  updatedAt: string;
}>;

/** A breed's texts in one language: its own, or the English ones marked as a fallback. */
export type BreedTranslationRow = Readonly<{
  name: string;
  reading: string | null;
  indexHeading: string;
  description: string | null;
  history: string | null;
  features: string | null;
  traits: string | null;
  health: string | null;
  notes: string | null;
  origin: string | null;
  isFallback: boolean;
  isHumanReviewed: boolean;
  /** The day the language's text last changed, as YYYY-MM-DD. */
  updatedAt: string;
}>;

export type BreedImageRow = Readonly<{
  view: string;
  path: string;
  width: number;
  height: number;
  contentType: string;
}>;

export type BreedRecognitionRow = Readonly<{
  kennelClubSlug: string;
  groupSlug: string | null;
  status: string;
  standardNumber: string | null;
}>;

/** A breed with every row it has in the tables keyed by breed. */
export type BreedRecord = Readonly<{
  breed: BreedRow;
  /** Every language has a row for every breed. */
  translations: ReadonlyMap<LocaleCode, BreedTranslationRow>;
  /** Other names in every language, in the data's order within each language. */
  alternativeNames: readonly Readonly<{ locale: LocaleCode; name: string }>[];
  /** Attribute slugs by field, in the data's order. */
  attributes: ReadonlyMap<string, readonly string[]>;
  /** Disease slugs, in the data's order. */
  diseases: readonly string[];
  /** In no particular order. */
  images: readonly BreedImageRow[];
  /** One per kennel club, in no particular order. */
  recognitions: readonly BreedRecognitionRow[];
}>;

/** The date Breed.updatedAt returns: the later of the breed's own day and its text's day. */
export const breedUpdatedAt = (breed: BreedRow, text: { updatedAt: string }): string =>
  breed.updatedAt > text.updatedAt ? breed.updatedAt : text.updatedAt;

/** What a resolver returns for a breed: its record and the language it answers in. */
export type BreedView = NodeValue & Readonly<{ record: BreedRecord; reference: Reference }>;

export const breedView = (record: BreedRecord, reference: Reference): BreedView => ({
  typeName: "Breed",
  record,
  reference,
});

/** Which value's breeds a connection, `breedIds` or `breedCount` lists. */
export type BreedScope =
  | Readonly<{ type: "attribute"; kind: AttributeKindName; slug: string; below: boolean }>
  | Readonly<{ type: "disease"; slug: string }>
  | Readonly<{ type: "kennelClub"; slug: string }>
  | Readonly<{ type: "kennelClubGroup"; kennelClub: string; slug: string }>;

/** A scope as one string, to key what is kept per scope. */
export const scopeKey = (scope: BreedScope): string => {
  switch (scope.type) {
    case "attribute":
      return `attribute:${scope.kind}:${scope.slug}:${scope.below ? "below" : "own"}`;
    case "disease":
      return `disease:${scope.slug}`;
    case "kennelClub":
      return `kennelClub:${scope.slug}`;
    case "kennelClubGroup":
      return `kennelClubGroup:${scope.kennelClub}:${scope.slug}`;
  }
};

export type Snapshot = Readonly<{
  /** The dataset's version and when it was built. */
  meta: Readonly<{ dataVersion: string; releasedAt: string }>;
  /** The languages, in the registry's order. */
  locales: readonly LocaleRow[];
  /** Every breed by its current slug. */
  breeds: ReadonlyMap<string, BreedRecord>;
  /** The breed with this slug, current or former; the current slug wins. */
  findBreed: (slug: string) => BreedRecord | undefined;
  /** The data in one language. */
  reference: (locale: LocaleCode) => Reference;
  /**
   * What a search matches each breed by (searchTextsOf), by slug: one index for every language,
   * built when a search first asks for it.
   */
  breedSearchTexts: () => ReadonlyMap<string, readonly SearchText[]>;
  /** The slugs of a value's breeds, in slug order. */
  breedSlugs: (scope: BreedScope) => readonly string[];
  /** The breeds of every attribute value (by `attributeKey`), for the list's filters. */
  attributeBreeds: ReadonlyMap<string, readonly string[]>;
  /** The breeds of every disease, by its slug. */
  diseaseBreeds: ReadonlyMap<string, readonly string[]>;
  /** Every breed a kennel club recognizes, filed in a group or not, by club slug. */
  kennelClubBreeds: ReadonlyMap<string, readonly string[]>;
  /** The breeds filed in each group itself (not those below it), by `groupKey`. */
  groupBreeds: ReadonlyMap<string, readonly string[]>;
}>;

export const attributeKey = (kind: string, slug: string) => `${kind}:${slug}`;
export const groupKey = (kennelClubSlug: string, groupSlug: string) =>
  `${kennelClubSlug}:${groupSlug}`;

const isLocale = (value: unknown): value is LocaleCode =>
  LOCALES.some((locale) => locale.code === value);

/** Rows in the data's order: by `position`, which counts within each breed (and field). */
const byPosition = <Row extends { position: number }>(rows: Row[]): Row[] =>
  rows.sort((left, right) => left.position - right.position);

const pushTo = <Key, Value>(map: Map<Key, Value[]>, key: Key, value: Value) => {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
};

/** Groups `pairs` by key, each group in slug order and frozen. */
const breedsByKey = (
  pairs: Iterable<readonly [key: string, breedSlug: string]>,
): ReadonlyMap<string, readonly string[]> => {
  const grouped = new Map<string, string[]>();
  for (const [key, breedSlug] of pairs) pushTo(grouped, key, breedSlug);
  return frozenMap([...grouped].map(([key, slugs]) => [key, frozenList(slugs.sort())]));
};

/** The fields a kind's values list their breeds by: `size`, not `kennelClubSize`. */
const LISTING_FIELDS: ReadonlyMap<string, string> = new Map(
  BREED_FIELDS.filter((field) => field.listsBreeds).map((field) => [field.field, field.kind]),
);

/**
 * Builds the snapshot of a dataset. The snapshot keeps the rows it needs and lets go of the rest,
 * so no function made here may name `dataset`: the lazy views would keep every row alive.
 */
export const buildSnapshot = (dataset: Dataset): Snapshot => {
  const meta = { dataVersion: dataset.version, releasedAt: dataset.builtAt };
  const {
    Locale: localeRows,
    Attribute: attributes,
    AttributeTranslation: attributeTranslations,
    Disease: diseases,
    DiseaseTranslation: diseaseTranslations,
    KennelClub: kennelClubs,
    KennelClubTranslation: kennelClubTranslations,
    KennelClubGroup: kennelClubGroups,
    KennelClubGroupTranslation: kennelClubGroupTranslations,
    Breed: breedRows,
    BreedTranslation: breedTranslations,
    BreedAlternativeName: alternativeNameRows,
    BreedFormerSlug: formerSlugRows,
    BreedImage: breedImages,
    BreedAttribute: breedAttributeRows,
    BreedDisease: breedDiseaseRows,
    BreedRecognition: recognitions,
  } = dataset.rows;

  const locales = localeRows
    .map(({ code, tag, position, endonym, imageViewSide, imageViewFront, imageAltTemplate }) => ({
      code,
      tag,
      position,
      endonym,
      imageViewSide,
      imageViewFront,
      imageAltTemplate,
    }))
    .sort((left, right) => left.position - right.position);

  // --- The breeds -------------------------------------------------------------------------
  const translationsOf = new Map<string, Map<LocaleCode, BreedTranslationRow>>();
  for (const row of breedTranslations) {
    if (!isLocale(row.locale)) continue;
    let translations = translationsOf.get(row.breedSlug);
    if (!translations) {
      translations = new Map();
      translationsOf.set(row.breedSlug, translations);
    }
    translations.set(row.locale, row);
  }
  const namesOf = new Map<string, { locale: LocaleCode; name: string }[]>();
  const alternativeNames = byPosition([...alternativeNameRows]);
  for (const { breedSlug, locale, name } of alternativeNames)
    if (isLocale(locale)) pushTo(namesOf, breedSlug, { locale, name });
  const attributesOf = new Map<string, Map<string, string[]>>();
  const breedAttributes = byPosition([...breedAttributeRows]);
  for (const { breedSlug, field, slug } of breedAttributes) {
    let fields = attributesOf.get(breedSlug);
    if (!fields) {
      fields = new Map();
      attributesOf.set(breedSlug, fields);
    }
    pushTo(fields, field, slug);
  }
  const breedDiseases = byPosition([...breedDiseaseRows]);
  const diseasesOf = new Map<string, string[]>();
  for (const { breedSlug, diseaseSlug } of breedDiseases)
    pushTo(diseasesOf, breedSlug, diseaseSlug);
  const imagesOf = new Map<string, BreedImageRow[]>();
  for (const { breedSlug, ...image } of breedImages) pushTo(imagesOf, breedSlug, image);
  const recognitionsOf = new Map<string, BreedRecognitionRow[]>();
  for (const { breedSlug, ...recognition } of recognitions)
    pushTo(recognitionsOf, breedSlug, recognition);

  const breeds = frozenMap(
    breedRows.map((breed) => {
      const record: BreedRecord = {
        breed,
        translations: frozenMap(translationsOf.get(breed.slug) ?? []),
        alternativeNames: namesOf.get(breed.slug) ?? [],
        attributes: frozenMap(attributesOf.get(breed.slug) ?? []),
        diseases: diseasesOf.get(breed.slug) ?? [],
        images: imagesOf.get(breed.slug) ?? [],
        recognitions: recognitionsOf.get(breed.slug) ?? [],
      };
      return [breed.slug, record] as const;
    }),
  );
  const formerSlugs = new Map(
    formerSlugRows.map(({ formerSlug, breedSlug }) => [formerSlug, breedSlug] as const),
  );

  // --- The breeds of every value ----------------------------------------------------------
  const attributeBreeds = breedsByKey(
    breedAttributes.flatMap(({ breedSlug, field, slug }) => {
      const kind = LISTING_FIELDS.get(field);
      return kind === undefined ? [] : [[attributeKey(kind, slug), breedSlug] as const];
    }),
  );
  const diseaseBreeds = breedsByKey(
    breedDiseases.map(({ breedSlug, diseaseSlug }) => [diseaseSlug, breedSlug] as const),
  );
  const kennelClubBreeds = breedsByKey(
    recognitions.map(({ breedSlug, kennelClubSlug }) => [kennelClubSlug, breedSlug] as const),
  );
  const groupBreeds = breedsByKey(
    recognitions.flatMap(({ breedSlug, kennelClubSlug, groupSlug }) =>
      groupSlug === null ? [] : [[groupKey(kennelClubSlug, groupSlug), breedSlug] as const],
    ),
  );
  // The trees, by the key of each node (attributeKey, groupKey): each node's children in the
  // data's order. The same in every language.
  const childrenOf = new Map<string, string[]>();
  for (const row of [...attributes].sort((left, right) => left.position - right.position))
    if (row.parentSlug !== null)
      pushTo(childrenOf, attributeKey(row.kind, row.parentSlug), attributeKey(row.kind, row.slug));
  for (const row of [...kennelClubGroups].sort((left, right) => left.position - right.position))
    if (row.parentSlug !== null)
      pushTo(
        childrenOf,
        groupKey(row.kennelClubSlug, row.parentSlug),
        groupKey(row.kennelClubSlug, row.slug),
      );
  /** The keys of every node below `key`; the data check rejects loops. */
  const keysBelow = (key: string): string[] => {
    const below: string[] = [];
    const visit = (parent: string) => {
      for (const child of childrenOf.get(parent) ?? []) {
        below.push(child);
        visit(child);
      }
    };
    visit(key);
    return below;
  };

  // --- What is built when first asked for -------------------------------------------------
  const scopes = new Map<string, readonly string[]>();
  const breedSlugs = (scope: BreedScope): readonly string[] => {
    const key = scopeKey(scope);
    const known = scopes.get(key);
    if (known) return known;
    const [byValue, own, withBelow] =
      scope.type === "attribute"
        ? [attributeBreeds, attributeKey(scope.kind, scope.slug), scope.below]
        : scope.type === "disease"
          ? [diseaseBreeds, scope.slug, false]
          : scope.type === "kennelClub"
            ? [kennelClubBreeds, scope.slug, false]
            : [groupBreeds, groupKey(scope.kennelClub, scope.slug), true];
    const below = withBelow ? keysBelow(own) : [];
    let slugs = byValue.get(own) ?? frozenList([]);
    if (below.length > 0) {
      const all = new Set(slugs);
      for (const other of below) for (const slug of byValue.get(other) ?? []) all.add(slug);
      slugs = frozenList([...all].sort());
    }
    scopes.set(key, slugs);
    return slugs;
  };

  let searchTexts: ReadonlyMap<string, readonly SearchText[]> | undefined;
  const references = new Map<LocaleCode, Reference>();
  const snapshot: Snapshot = {
    meta,
    locales,
    breeds,
    findBreed: (slug) => {
      const current = breeds.get(slug);
      if (current) return current;
      const renamed = formerSlugs.get(slug);
      return renamed === undefined ? undefined : breeds.get(renamed);
    },
    reference: (locale) => {
      let reference = references.get(locale);
      if (!reference) {
        const inLocale = <Row extends { locale: string }>(translations: readonly Row[]) =>
          translations.filter((row) => row.locale === locale);
        let breedList: BreedListIndex | undefined;
        const ordered = new Map<string, readonly BreedListEntry[]>();
        reference = {
          locale,
          snapshot,
          attributes: indexAttributes(attributes, inLocale(attributeTranslations)),
          diseases: indexDiseases(diseases, inLocale(diseaseTranslations)),
          kennelClubs: indexKennelClubs(kennelClubs, inLocale(kennelClubTranslations)),
          kennelClubGroups: indexKennelClubGroups(
            kennelClubGroups,
            inLocale(kennelClubGroupTranslations),
          ),
          breedList: () => {
            if (!breedList) {
              breedList = indexBreedList(locale, [...breeds.values()]);
              deepFreeze(breedList, new Set([snapshot]));
            }
            return breedList;
          },
          scopedBreeds: (scope, order) => {
            const key = `${scopeKey(scope)}:${orderKey(order)}`;
            let list = ordered.get(key);
            if (!list) {
              const { entries: all, places: rank } = orderedBreeds(
                (reference as Reference).breedList(),
                order,
              );
              const places = breedSlugs(scope)
                .map((slug) => rank.get(slug))
                .filter((place): place is number => place !== undefined)
                .sort((left, right) => left - right);
              list = frozenList(places.map((place) => all[place] as BreedListEntry));
              ordered.set(key, list);
            }
            return list;
          },
        };
        // The snapshot is frozen already; walking it again for each language would take long.
        deepFreeze(reference, new Set([snapshot]));
        references.set(locale, reference);
      }
      return reference;
    },
    breedSearchTexts: () => {
      if (!searchTexts) {
        searchTexts = frozenMap(
          [...breeds.values()].map((record) => [record.breed.slug, searchTextsOf(record)]),
        );
        deepFreeze(searchTexts);
      }
      return searchTexts;
    },
    breedSlugs,
    attributeBreeds,
    diseaseBreeds,
    kennelClubBreeds,
    groupBreeds,
  };
  deepFreeze(snapshot);
  return snapshot;
};
