/**
 * The reference data (attribute values, diseases and kennel clubs with their texts) for one
 * language, joined in memory from the snapshot's rows (snapshot.ts).
 */
import { ATTRIBUTE_KINDS, type AttributeKindName } from "../registry/attributes";
import type { LocaleCode } from "../registry/locales";
import type { BreedListEntry, BreedListIndex } from "./breedList";
import { frozenList, frozenMap } from "./frozen";
import type { BreedScope, Snapshot } from "./snapshot";
import { childrenIndex } from "./tree";

export type AttributeRow = Readonly<{
  kind: string;
  slug: string;
  parentSlug: string | null;
  position: number;
  hexCodes: string | null;
  isoCode: string | null;
  countryKind: string | null;
}>;

export type AttributeTranslationRow = Readonly<{
  kind: string;
  slug: string;
  locale: string;
  name: string;
  description: string | null;
  reading: string | null;
  sortOrder: number;
  indexHeading: string | null;
  isFallback: boolean;
}>;

export type DiseaseRow = Readonly<{ slug: string; position: number }>;

export type DiseaseTranslationRow = Readonly<{
  diseaseSlug: string;
  locale: string;
  name: string;
  reading: string | null;
  sortOrder: number;
  indexHeading: string;
  description: string | null;
  sourceUrl: string | null;
  sourceTitle: string | null;
  sourcePublisher: string | null;
  isFallback: boolean;
}>;

export type KennelClubRow = Readonly<{
  slug: string;
  abbreviation: string;
  countrySlug: string | null;
  websiteUrl: string | null;
  position: number;
}>;

export type KennelClubTranslationRow = Readonly<{
  kennelClubSlug: string;
  locale: string;
  name: string;
  isFallback: boolean;
}>;

export type KennelClubGroupRow = Readonly<{
  kennelClubSlug: string;
  slug: string;
  parentSlug: string | null;
  position: number;
}>;

export type KennelClubGroupTranslationRow = Readonly<{
  kennelClubSlug: string;
  groupSlug: string;
  locale: string;
  name: string;
  description: string | null;
  isFallback: boolean;
}>;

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

export type KennelClubEntry = Readonly<{
  slug: string;
  abbreviation: string;
  countrySlug: string | null;
  websiteUrl: string | null;
  /** The place in the clubs' values file, from 0. */
  position: number;
  name: string;
  isFallback: boolean;
}>;

export type KennelClubIndex = Readonly<{
  values: readonly KennelClubEntry[];
  bySlug: ReadonlyMap<string, KennelClubEntry>;
}>;

export type KennelClubGroupEntry = Readonly<{
  kennelClubSlug: string;
  slug: string;
  parentSlug: string | null;
  /** The place in the club's groups file, from 0. */
  position: number;
  name: string;
  description: string | null;
  /** Groups have no readings; null so that they share the attributes' resolvers. */
  reading: null;
  indexHeading: null;
  isFallback: boolean;
}>;

/** One club's groups, in `position` order, and the ways to look them up. */
export type ClubGroupIndex = Readonly<{
  /** The groups without a parent. */
  topLevel: readonly KennelClubGroupEntry[];
  bySlug: ReadonlyMap<string, KennelClubGroupEntry>;
  /** The children of each group, by its slug. */
  childrenOf: ReadonlyMap<string, readonly KennelClubGroupEntry[]>;
}>;

/** Every club's groups, by club slug. A club without groups has no entry. */
export type KennelClubGroupIndex = ReadonlyMap<string, ClubGroupIndex>;

/** The data in one language, from the snapshot it belongs to. */
export type Reference = Readonly<{
  locale: LocaleCode;
  /** The snapshot, for the same data in another language. */
  snapshot: Snapshot;
  attributes: AttributeIndex;
  diseases: DiseaseIndex;
  kennelClubs: KennelClubIndex;
  kennelClubGroups: KennelClubGroupIndex;
  /** Every breed as the list orders, filters and searches it, built when first asked for. */
  breedList: () => BreedListIndex;
  /** A value's breeds in an order of the list, built when first asked for and kept. */
  scopedBreeds: (scope: BreedScope, field: "NAME" | "UPDATED_AT") => readonly BreedListEntry[];
}>;

export const indexAttributes = (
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
    index.set(
      kind,
      Object.freeze({
        values: frozenList(values),
        bySlug: frozenMap(values.map((value) => [value.slug, value])),
        childrenOf: childrenIndex(values),
      }),
    );
  }
  return frozenMap(index);
};

export const indexDiseases = (
  rows: readonly DiseaseRow[],
  translations: readonly DiseaseTranslationRow[],
): DiseaseIndex => {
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
  return Object.freeze({
    values: frozenList(values),
    bySlug: frozenMap(values.map((value) => [value.slug, value])),
  });
};

export const indexKennelClubs = (
  rows: readonly KennelClubRow[],
  translations: readonly KennelClubTranslationRow[],
): KennelClubIndex => {
  const textOf = new Map(translations.map((text) => [text.kennelClubSlug, text]));
  const values = rows
    .map((row): KennelClubEntry => {
      const text = textOf.get(row.slug);
      if (!text) throw new Error(`Kennel club ${row.slug} has no text in this language`);
      return Object.freeze({
        slug: row.slug,
        abbreviation: row.abbreviation,
        countrySlug: row.countrySlug,
        websiteUrl: row.websiteUrl,
        position: row.position,
        name: text.name,
        isFallback: text.isFallback,
      });
    })
    .sort((left, right) => left.position - right.position);
  return Object.freeze({
    values: frozenList(values),
    bySlug: frozenMap(values.map((value) => [value.slug, value])),
  });
};

export const indexKennelClubGroups = (
  rows: readonly KennelClubGroupRow[],
  translations: readonly KennelClubGroupTranslationRow[],
): KennelClubGroupIndex => {
  const textOf = new Map(
    translations.map((text) => [`${text.kennelClubSlug}:${text.groupSlug}`, text]),
  );
  const entries = rows
    .map((row): KennelClubGroupEntry => {
      const text = textOf.get(`${row.kennelClubSlug}:${row.slug}`);
      if (!text)
        throw new Error(`Group ${row.kennelClubSlug}/${row.slug} has no text in this language`);
      return Object.freeze({
        kennelClubSlug: row.kennelClubSlug,
        slug: row.slug,
        parentSlug: row.parentSlug,
        position: row.position,
        name: text.name,
        description: text.description,
        reading: null,
        indexHeading: null,
        isFallback: text.isFallback,
      });
    })
    .sort((left, right) => left.position - right.position);
  const byClub = new Map<string, KennelClubGroupEntry[]>();
  for (const entry of entries) {
    const groups = byClub.get(entry.kennelClubSlug);
    if (groups) groups.push(entry);
    else byClub.set(entry.kennelClubSlug, [entry]);
  }
  const index = new Map<string, ClubGroupIndex>();
  for (const [club, groups] of byClub) {
    index.set(
      club,
      Object.freeze({
        topLevel: frozenList(groups.filter((group) => group.parentSlug === null)),
        bySlug: frozenMap(groups.map((group) => [group.slug, group])),
        childrenOf: childrenIndex(groups),
      }),
    );
  }
  return frozenMap(index);
};
