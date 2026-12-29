/**
 * The whole dataset in memory: every table read once, in one consistent read, and indexed for
 * the resolvers, which then answer from memory without another statement. The data changes only
 * with a data release, and all of it fits in a few tens of megabytes, so a runtime keeps one
 * snapshot for as long as its data version lasts (snapshotStore.ts) and every request shares it.
 *
 * Everything reachable from a snapshot is frozen: every later request reads the same objects.
 * The views that depend on a language (the reference indexes and the breed list) and the breeds
 * of each value are built from the loaded rows the first time a request asks for them, and kept.
 */
import { type AttributeKindName, BREED_FIELDS } from "../registry/attributes";
import { LOCALES, type LocaleCode } from "../registry/locales";
import { type BreedListEntry, type BreedListIndex, indexBreedList } from "./breedList";
import { deepFreeze, frozenList, frozenMap } from "./frozen";
import type { NodeValue } from "./module";
import {
  type AttributeRow,
  type AttributeTranslationRow,
  type DiseaseRow,
  type DiseaseTranslationRow,
  indexAttributes,
  indexDiseases,
  indexKennelClubGroups,
  indexKennelClubs,
  type KennelClubGroupRow,
  type KennelClubGroupTranslationRow,
  type KennelClubRow,
  type KennelClubTranslationRow,
  type Reference,
} from "./reference";

/** Rows as a raw read hands them back: column name to value. */
export type TableRows = readonly Readonly<Record<string, unknown>>[];

/**
 * Sends `statements` as one read of one state of the database (on D1 a batch, on SQLite a
 * transaction) and returns each statement's rows, in order.
 */
export type ReadTables = (statements: readonly string[]) => Promise<readonly TableRows[]>;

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
  /** The rows of `_meta` the release recorded, read with the rest of the data. */
  meta: Readonly<{ dataVersion: string | null; releasedAt: string | null }>;
  /** The rows of the Locale table, in the registry's order. */
  locales: readonly LocaleRow[];
  /** Every breed by its current slug. */
  breeds: ReadonlyMap<string, BreedRecord>;
  /** The breed with this slug, current or former; the current slug wins. */
  findBreed: (slug: string) => BreedRecord | undefined;
  /** The data in one language. */
  reference: (locale: LocaleCode) => Reference;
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

/**
 * The statements of the load, one per table, each read whole. No ORDER BY: D1 counts a sort in
 * a temporary B-tree as reading every row twice, so rows are put in order in memory.
 */
const TABLES = {
  meta: `SELECT "key", "value" FROM "_meta"`,
  locales: `SELECT "code", "tag", "position", "endonym", "imageViewSide", "imageViewFront", "imageAltTemplate" FROM "Locale"`,
  attributes: `SELECT "kind", "slug", "parentSlug", "position", "hexCodes", "isoCode", "countryKind" FROM "Attribute"`,
  attributeTranslations: `SELECT "kind", "slug", "locale", "name", "description", "reading", "sortOrder", "indexHeading", "isFallback" FROM "AttributeTranslation"`,
  diseases: `SELECT "slug", "position" FROM "Disease"`,
  diseaseTranslations: `SELECT "diseaseSlug", "locale", "name", "reading", "sortOrder", "indexHeading", "description", "sourceUrl", "sourceTitle", "sourcePublisher", "isFallback" FROM "DiseaseTranslation"`,
  kennelClubs: `SELECT "slug", "abbreviation", "countrySlug", "websiteUrl", "position" FROM "KennelClub"`,
  kennelClubTranslations: `SELECT "kennelClubSlug", "locale", "name", "isFallback" FROM "KennelClubTranslation"`,
  kennelClubGroups: `SELECT "kennelClubSlug", "slug", "parentSlug", "position" FROM "KennelClubGroup"`,
  kennelClubGroupTranslations: `SELECT "kennelClubSlug", "groupSlug", "locale", "name", "description", "isFallback" FROM "KennelClubGroupTranslation"`,
  breeds: `SELECT "slug", "heightMin", "heightMax", "weightMin", "weightMax", "lifeExpectancy", "updatedAt" FROM "Breed"`,
  formerSlugs: `SELECT "formerSlug", "breedSlug" FROM "BreedFormerSlug"`,
  breedTranslations: `SELECT "breedSlug", "locale", "name", "reading", "indexHeading", "description", "history", "features", "traits", "health", "notes", "origin", "isFallback", "isHumanReviewed", "updatedAt" FROM "BreedTranslation"`,
  alternativeNames: `SELECT "breedSlug", "locale", "name", "position" FROM "BreedAlternativeName"`,
  breedAttributes: `SELECT "breedSlug", "field", "slug", "position" FROM "BreedAttribute"`,
  breedDiseases: `SELECT "breedSlug", "diseaseSlug", "position" FROM "BreedDisease"`,
  breedImages: `SELECT "breedSlug", "view", "path", "width", "height", "contentType" FROM "BreedImage"`,
  recognitions: `SELECT "breedSlug", "kennelClubSlug", "groupSlug", "status", "standardNumber" FROM "BreedRecognition"`,
} as const;

type TableName = keyof typeof TABLES;
const TABLE_NAMES = Object.keys(TABLES) as TableName[];

/** The statements a snapshot is loaded with: the whole of what a runtime ever sends. */
export const SNAPSHOT_STATEMENTS: readonly string[] = TABLE_NAMES.map((name) => TABLES[name]);

// Raw reads hand values back as SQLite stores them: booleans as 0 and 1 (or as booleans, by
// driver), whole numbers as numbers.
const text = (value: unknown) => value as string;
const textOrNull = (value: unknown) => (value === null || value === undefined ? null : text(value));
const numberOf = (value: unknown) => Number(value);
const numberOrNull = (value: unknown) =>
  value === null || value === undefined ? null : Number(value);
const isTrue = (value: unknown) => Number(value) === 1;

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

/** The load's rows by table. */
const tablesOf = (results: readonly TableRows[]): Record<TableName, TableRows> => {
  if (results.length !== TABLE_NAMES.length)
    throw new Error(`The load returned ${results.length} tables, not ${TABLE_NAMES.length}`);
  return Object.fromEntries(
    TABLE_NAMES.map((name, index) => [name, results[index] ?? []]),
  ) as Record<TableName, TableRows>;
};

const metaValue = (rows: TableRows, key: string) =>
  textOrNull(rows.find((row) => row.key === key)?.value ?? null);

/**
 * Builds a snapshot from the rows of the load, in SNAPSHOT_STATEMENTS order. No function made
 * here may name `results` or `rows`: the snapshot's lazy views would keep every raw row alive.
 */
export const buildSnapshot = (results: readonly TableRows[]): Snapshot => {
  const rows = tablesOf(results);
  const meta = {
    dataVersion: metaValue(rows.meta, "dataVersion"),
    releasedAt: metaValue(rows.meta, "releasedAt"),
  };

  const locales = rows.locales
    .map(
      (row): LocaleRow => ({
        code: text(row.code),
        tag: text(row.tag),
        position: numberOf(row.position),
        endonym: text(row.endonym),
        imageViewSide: text(row.imageViewSide),
        imageViewFront: text(row.imageViewFront),
        imageAltTemplate: text(row.imageAltTemplate),
      }),
    )
    .sort((left, right) => left.position - right.position);

  // --- The reference tables ---------------------------------------------------------------
  const attributes = rows.attributes.map(
    (row): AttributeRow => ({
      kind: text(row.kind),
      slug: text(row.slug),
      parentSlug: textOrNull(row.parentSlug),
      position: numberOf(row.position),
      hexCodes: textOrNull(row.hexCodes),
      isoCode: textOrNull(row.isoCode),
      countryKind: textOrNull(row.countryKind),
    }),
  );
  const attributeTranslations = rows.attributeTranslations.map(
    (row): AttributeTranslationRow => ({
      kind: text(row.kind),
      slug: text(row.slug),
      locale: text(row.locale),
      name: text(row.name),
      description: textOrNull(row.description),
      reading: textOrNull(row.reading),
      sortOrder: numberOf(row.sortOrder),
      indexHeading: textOrNull(row.indexHeading),
      isFallback: isTrue(row.isFallback),
    }),
  );
  const diseases = rows.diseases.map(
    (row): DiseaseRow => ({ slug: text(row.slug), position: numberOf(row.position) }),
  );
  const diseaseTranslations = rows.diseaseTranslations.map(
    (row): DiseaseTranslationRow => ({
      diseaseSlug: text(row.diseaseSlug),
      locale: text(row.locale),
      name: text(row.name),
      reading: textOrNull(row.reading),
      sortOrder: numberOf(row.sortOrder),
      indexHeading: text(row.indexHeading),
      description: textOrNull(row.description),
      sourceUrl: textOrNull(row.sourceUrl),
      sourceTitle: textOrNull(row.sourceTitle),
      sourcePublisher: textOrNull(row.sourcePublisher),
      isFallback: isTrue(row.isFallback),
    }),
  );
  const kennelClubs = rows.kennelClubs.map(
    (row): KennelClubRow => ({
      slug: text(row.slug),
      abbreviation: text(row.abbreviation),
      countrySlug: textOrNull(row.countrySlug),
      websiteUrl: textOrNull(row.websiteUrl),
      position: numberOf(row.position),
    }),
  );
  const kennelClubTranslations = rows.kennelClubTranslations.map(
    (row): KennelClubTranslationRow => ({
      kennelClubSlug: text(row.kennelClubSlug),
      locale: text(row.locale),
      name: text(row.name),
      isFallback: isTrue(row.isFallback),
    }),
  );
  const kennelClubGroups = rows.kennelClubGroups.map(
    (row): KennelClubGroupRow => ({
      kennelClubSlug: text(row.kennelClubSlug),
      slug: text(row.slug),
      parentSlug: textOrNull(row.parentSlug),
      position: numberOf(row.position),
    }),
  );
  const kennelClubGroupTranslations = rows.kennelClubGroupTranslations.map(
    (row): KennelClubGroupTranslationRow => ({
      kennelClubSlug: text(row.kennelClubSlug),
      groupSlug: text(row.groupSlug),
      locale: text(row.locale),
      name: text(row.name),
      description: textOrNull(row.description),
      isFallback: isTrue(row.isFallback),
    }),
  );

  // --- The breeds -------------------------------------------------------------------------
  const translationsOf = new Map<string, Map<LocaleCode, BreedTranslationRow>>();
  for (const row of rows.breedTranslations) {
    if (!isLocale(row.locale)) continue;
    const slug = text(row.breedSlug);
    let translations = translationsOf.get(slug);
    if (!translations) {
      translations = new Map();
      translationsOf.set(slug, translations);
    }
    translations.set(row.locale, {
      name: text(row.name),
      reading: textOrNull(row.reading),
      indexHeading: text(row.indexHeading),
      description: textOrNull(row.description),
      history: textOrNull(row.history),
      features: textOrNull(row.features),
      traits: textOrNull(row.traits),
      health: textOrNull(row.health),
      notes: textOrNull(row.notes),
      origin: textOrNull(row.origin),
      isFallback: isTrue(row.isFallback),
      isHumanReviewed: isTrue(row.isHumanReviewed),
      updatedAt: text(row.updatedAt),
    });
  }
  const namesOf = new Map<string, { locale: LocaleCode; name: string }[]>();
  const alternativeNames = byPosition(
    rows.alternativeNames.map((row) => ({
      breedSlug: text(row.breedSlug),
      locale: row.locale,
      name: text(row.name),
      position: numberOf(row.position),
    })),
  );
  for (const { breedSlug, locale, name } of alternativeNames)
    if (isLocale(locale)) pushTo(namesOf, breedSlug, { locale, name });
  const attributesOf = new Map<string, Map<string, string[]>>();
  const breedAttributes = byPosition(
    rows.breedAttributes.map((row) => ({
      breedSlug: text(row.breedSlug),
      field: text(row.field),
      slug: text(row.slug),
      position: numberOf(row.position),
    })),
  );
  for (const { breedSlug, field, slug } of breedAttributes) {
    let fields = attributesOf.get(breedSlug);
    if (!fields) {
      fields = new Map();
      attributesOf.set(breedSlug, fields);
    }
    pushTo(fields, field, slug);
  }
  const breedDiseases = byPosition(
    rows.breedDiseases.map((row) => ({
      breedSlug: text(row.breedSlug),
      diseaseSlug: text(row.diseaseSlug),
      position: numberOf(row.position),
    })),
  );
  const diseasesOf = new Map<string, string[]>();
  for (const { breedSlug, diseaseSlug } of breedDiseases)
    pushTo(diseasesOf, breedSlug, diseaseSlug);
  const imagesOf = new Map<string, BreedImageRow[]>();
  for (const row of rows.breedImages)
    pushTo(imagesOf, text(row.breedSlug), {
      view: text(row.view),
      path: text(row.path),
      width: numberOf(row.width),
      height: numberOf(row.height),
      contentType: text(row.contentType),
    });
  const recognitions = rows.recognitions.map((row) => ({
    breedSlug: text(row.breedSlug),
    kennelClubSlug: text(row.kennelClubSlug),
    groupSlug: textOrNull(row.groupSlug),
    status: text(row.status),
    standardNumber: textOrNull(row.standardNumber),
  }));
  const recognitionsOf = new Map<string, BreedRecognitionRow[]>();
  for (const { breedSlug, ...recognition } of recognitions)
    pushTo(recognitionsOf, breedSlug, recognition);

  const breeds = frozenMap(
    rows.breeds.map((row) => {
      const slug = text(row.slug);
      const record: BreedRecord = {
        breed: {
          slug,
          heightMin: numberOrNull(row.heightMin),
          heightMax: numberOrNull(row.heightMax),
          weightMin: numberOrNull(row.weightMin),
          weightMax: numberOrNull(row.weightMax),
          lifeExpectancy: numberOrNull(row.lifeExpectancy),
          updatedAt: text(row.updatedAt),
        },
        translations: frozenMap(translationsOf.get(slug) ?? []),
        alternativeNames: namesOf.get(slug) ?? [],
        attributes: frozenMap(attributesOf.get(slug) ?? []),
        diseases: diseasesOf.get(slug) ?? [],
        images: imagesOf.get(slug) ?? [],
        recognitions: recognitionsOf.get(slug) ?? [],
      };
      return [slug, record] as const;
    }),
  );
  const formerSlugs = new Map(
    rows.formerSlugs.map((row) => [text(row.formerSlug), text(row.breedSlug)] as const),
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
          scopedBreeds: (scope, field) => {
            const key = `${scopeKey(scope)}:${field}`;
            let list = ordered.get(key);
            if (!list) {
              const index = (reference as Reference).breedList();
              const all = field === "NAME" ? index.byName : index.byUpdatedAt;
              const rank = field === "NAME" ? index.nameRank : index.updatedAtRank;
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
    breedSlugs,
    attributeBreeds,
    diseaseBreeds,
    kennelClubBreeds,
    groupBreeds,
  };
  deepFreeze(snapshot);
  return snapshot;
};

/** Reads every table in one read and builds the snapshot of what it returned. */
export const loadSnapshot = async (readTables: ReadTables): Promise<Snapshot> =>
  buildSnapshot(await readTables(SNAPSHOT_STATEMENTS));
