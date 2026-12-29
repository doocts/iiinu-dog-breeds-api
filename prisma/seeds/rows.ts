/**
 * Turns the data that loadSeedData read into the rows of every table, without touching a
 * database. Values are taken as the data writes them; what the data leaves out becomes null.
 */
import type { Prisma } from "@prisma/client";
import { assignSortOrders, indexHeadingOf } from "../../shared/collation";
import type { SeedData, Translations } from "../../shared/data/load";
import { ATTRIBUTE_KINDS, BREED_FIELDS } from "../../shared/registry/attributes";
import { DEFAULT_LOCALE, LOCALES, type LocaleCode } from "../../shared/registry/locales";

/** Every column spelled out, so that a column the seed forgets fails to compile. */
type Row<T> = Required<T>;

/** The rows of each table, keyed by table, in an order that inserts parents before children. */
export type DatabaseRows = {
  Locale: Row<Prisma.LocaleCreateManyInput>[];
  AttributeKind: Row<Prisma.AttributeKindCreateManyInput>[];
  BreedField: Row<Prisma.BreedFieldCreateManyInput>[];
  Attribute: Row<Prisma.AttributeCreateManyInput>[];
  AttributeTranslation: Row<Prisma.AttributeTranslationCreateManyInput>[];
  Disease: Row<Prisma.DiseaseCreateManyInput>[];
  DiseaseTranslation: Row<Prisma.DiseaseTranslationCreateManyInput>[];
  KennelClub: Row<Prisma.KennelClubCreateManyInput>[];
  KennelClubTranslation: Row<Prisma.KennelClubTranslationCreateManyInput>[];
  KennelClubGroup: Row<Prisma.KennelClubGroupCreateManyInput>[];
  KennelClubGroupTranslation: Row<Prisma.KennelClubGroupTranslationCreateManyInput>[];
  Breed: Row<Prisma.BreedCreateManyInput>[];
  BreedTranslation: Row<Prisma.BreedTranslationCreateManyInput>[];
  BreedAlternativeName: Row<Prisma.BreedAlternativeNameCreateManyInput>[];
  BreedFormerSlug: Row<Prisma.BreedFormerSlugCreateManyInput>[];
  BreedImage: Row<Prisma.BreedImageCreateManyInput>[];
  BreedAttribute: Row<Prisma.BreedAttributeCreateManyInput>[];
  BreedDisease: Row<Prisma.BreedDiseaseCreateManyInput>[];
  BreedRecognition: Row<Prisma.BreedRecognitionCreateManyInput>[];
};

const KENNEL_CLUB_COUNTRY_KIND = "countries";
const IMAGE_CONTENT_TYPE = "image/png";

type Localized<T> = { locale: LocaleCode; value: T; isFallback: boolean };

/**
 * The row's version in each registered language: its own, or a copy of the default language's
 * marked as a fallback. The loader guarantees the default language exists.
 */
function inEveryLanguage<T>(translations: Translations<T>, owner: string): Localized<T>[] {
  const fallback = translations[DEFAULT_LOCALE];
  if (fallback === undefined) throw new Error(`${owner} has no ${DEFAULT_LOCALE} text`);
  return LOCALES.map(({ code }) => {
    const own = translations[code];
    return own === undefined
      ? { locale: code, value: fallback, isFallback: true }
      : { locale: code, value: own, isFallback: false };
  });
}

type Named = { name: string; reading?: string | undefined };

/**
 * `sortOrder` and `indexHeading` for each row in each language, computed by that language's
 * rules from the row's text in it (a fallback row's English text included).
 */
function collate<T>(
  texts: ReadonlyMap<T, Localized<Named>[]>,
): (row: T, locale: LocaleCode) => { sortOrder: number; indexHeading: string } {
  const rows = [...texts.keys()];
  const textIn = (row: T, locale: LocaleCode): Named => {
    const text = texts.get(row)?.find((entry) => entry.locale === locale)?.value;
    if (!text) throw new Error(`A row has no text in ${locale}`);
    return text;
  };
  const orders = new Map<LocaleCode, Map<T, number>>();
  for (const { code } of LOCALES) {
    orders.set(
      code,
      assignSortOrders(code, rows, (row) => named(textIn(row, code))),
    );
  }
  return (row, locale) => {
    const sortOrder = orders.get(locale)?.get(row);
    if (sortOrder === undefined) throw new Error(`A row has no sort order in ${locale}`);
    return { sortOrder, indexHeading: indexHeadingOf(locale, named(textIn(row, locale))) };
  };
}

const named = ({ name, reading }: Named) => ({ name, reading: reading ?? null });

/**
 * The rows of a tree, each with its position in the file, ordered so that each parent comes
 * before its children (the seed inserts them in this order); otherwise as given.
 */
function treeRowsParentsFirst<T extends { slug: string; parent?: string | undefined }>(
  rows: readonly T[],
): Array<{ row: T; position: number }> {
  const placed = new Set<string>();
  const ordered: Array<{ row: T; position: number }> = [];
  let remaining = rows.map((row, position) => ({ row, position }));
  while (remaining.length > 0) {
    const next = remaining.filter(({ row }) => row.parent === undefined || placed.has(row.parent));
    if (next.length === 0)
      throw new Error(`A parent is missing or forms a loop: ${remaining[0]?.row.slug}`);
    for (const entry of next) {
      placed.add(entry.row.slug);
      ordered.push(entry);
    }
    remaining = remaining.filter(({ row }) => !placed.has(row.slug));
  }
  return ordered;
}

export function buildRows(data: SeedData): DatabaseRows {
  const rows: DatabaseRows = {
    Locale: LOCALES.map(({ code, tag }, position) => {
      const words = data.localeWords[code];
      return {
        code,
        tag,
        position,
        endonym: words.endonym,
        imageViewSide: words.imageViews.side,
        imageViewFront: words.imageViews.front,
        imageAltTemplate: words.imageAlt,
      };
    }),
    AttributeKind: ATTRIBUTE_KINDS.map(({ kind }, position) => ({ kind, position })),
    BreedField: BREED_FIELDS.map(({ field, kind, cardinality, listsBreeds }) => ({
      field,
      kind,
      cardinality,
      listsBreeds,
    })),
    Attribute: [],
    AttributeTranslation: [],
    Disease: [],
    DiseaseTranslation: [],
    KennelClub: [],
    KennelClubTranslation: [],
    KennelClubGroup: [],
    KennelClubGroupTranslation: [],
    Breed: [],
    BreedTranslation: [],
    BreedAlternativeName: [],
    BreedFormerSlug: [],
    BreedImage: [],
    BreedAttribute: [],
    BreedDisease: [],
    BreedRecognition: [],
  };

  for (const { kind, hasReading } of ATTRIBUTE_KINDS) {
    const values = data.attributes[kind];
    const localized = new Map(
      values.map((value) => [value, inEveryLanguage(value.translations, `${kind}/${value.slug}`)]),
    );
    const collation = collate(localized);
    for (const { row: value, position } of treeRowsParentsFirst(values)) {
      rows.Attribute.push({
        kind,
        slug: value.slug,
        parentSlug: value.parent ?? null,
        position,
        hexCodes: value.hexCodes === undefined ? null : JSON.stringify(value.hexCodes),
        isoCode: value.isoCode ?? null,
        countryKind: value.countryKind ?? null,
      });
    }
    values.forEach((value, position) => {
      // Kinds without readings, such as sizes, are not indexed: their names have no
      // alphabetical order that means anything, so they keep the order of the values file.
      const order = (locale: LocaleCode) =>
        hasReading ? collation(value, locale) : { sortOrder: position + 1, indexHeading: null };
      for (const { locale, value: text, isFallback } of localized.get(value) ?? []) {
        rows.AttributeTranslation.push({
          kind,
          slug: value.slug,
          locale,
          name: text.name,
          description: text.description ?? null,
          reading: text.reading ?? null,
          ...order(locale),
          isFallback,
        });
      }
    });
  }

  const diseaseTexts = new Map(
    data.diseases.map((disease) => [
      disease,
      inEveryLanguage(disease.translations, `disease ${disease.slug}`),
    ]),
  );
  const diseaseCollation = collate(diseaseTexts);
  data.diseases.forEach((disease, position) => {
    rows.Disease.push({ slug: disease.slug, position });
    for (const { locale, value: text, isFallback } of diseaseTexts.get(disease) ?? []) {
      // A source belongs to the language that cites it; a fallback row cites none.
      const source = isFallback ? undefined : text.source;
      rows.DiseaseTranslation.push({
        diseaseSlug: disease.slug,
        locale,
        name: text.name,
        reading: text.reading ?? null,
        ...diseaseCollation(disease, locale),
        description: text.description ?? null,
        sourceUrl: source?.url ?? null,
        sourceTitle: source?.title ?? null,
        sourcePublisher: source?.publisher ?? null,
        isFallback,
      });
    }
  });

  data.kennelClubs.forEach((club, position) => {
    rows.KennelClub.push({
      slug: club.slug,
      abbreviation: club.abbreviation,
      countryAttributeKind: KENNEL_CLUB_COUNTRY_KIND,
      countrySlug: club.country ?? null,
      websiteUrl: club.websiteUrl ?? null,
      position,
    });
    for (const { locale, value, isFallback } of inEveryLanguage(club.translations, club.slug)) {
      rows.KennelClubTranslation.push({
        kennelClubSlug: club.slug,
        locale,
        name: value.name,
        isFallback,
      });
    }
    for (const { row: group, position } of treeRowsParentsFirst(club.groups)) {
      rows.KennelClubGroup.push({
        kennelClubSlug: club.slug,
        slug: group.slug,
        parentSlug: group.parent ?? null,
        position,
      });
    }
    for (const group of club.groups) {
      const texts = inEveryLanguage(group.translations, `${club.slug}/${group.slug}`);
      for (const { locale, value, isFallback } of texts) {
        rows.KennelClubGroupTranslation.push({
          kennelClubSlug: club.slug,
          groupSlug: group.slug,
          locale,
          name: value.name,
          description: value.description ?? null,
          isFallback,
        });
      }
    }
  });

  const breedTexts = new Map(
    data.breeds.map((breed) => [breed, inEveryLanguage(breed.translations, breed.slug)]),
  );
  const breedCollation = collate(breedTexts);
  for (const breed of data.breeds) {
    rows.Breed.push({
      slug: breed.slug,
      heightMin: breed.heightCm?.min ?? null,
      heightMax: breed.heightCm?.max ?? null,
      weightMin: breed.weightKg?.min ?? null,
      weightMax: breed.weightKg?.max ?? null,
      lifeExpectancy: breed.lifeExpectancyYears ?? null,
      updatedAt: breed.updatedAt,
    });
    for (const { locale, value: text, isFallback } of breedTexts.get(breed) ?? []) {
      rows.BreedTranslation.push({
        breedSlug: breed.slug,
        locale,
        name: text.name,
        reading: text.reading ?? null,
        ...breedCollation(breed, locale),
        description: text.description ?? null,
        history: text.history ?? null,
        features: text.features ?? null,
        traits: text.traits ?? null,
        health: text.health ?? null,
        notes: text.notes ?? null,
        origin: text.origin ?? null,
        isFallback,
        // A fallback row shows the English text, so it carries the English review and date.
        isHumanReviewed: text.isHumanReviewed,
        updatedAt: text.updatedAt,
      });
    }
    // Other names are not copied across languages: an English name is not a Japanese one.
    for (const { code } of LOCALES) {
      breed.translations[code]?.alternativeNames.forEach((name, position) => {
        rows.BreedAlternativeName.push({ breedSlug: breed.slug, locale: code, name, position });
      });
    }
    for (const formerSlug of breed.formerSlugs ?? []) {
      rows.BreedFormerSlug.push({ formerSlug, breedSlug: breed.slug });
    }
    for (const { view, width, height } of breed.images) {
      rows.BreedImage.push({
        breedSlug: breed.slug,
        view,
        path: `breeds/${breed.slug}/${view}.png`,
        width,
        height,
        contentType: IMAGE_CONTENT_TYPE,
      });
    }
    for (const { field, kind, cardinality } of BREED_FIELDS) {
      const value: string | string[] | undefined = breed[field];
      const slugs = value === undefined ? [] : typeof value === "string" ? [value] : value;
      slugs.forEach((slug, position) => {
        rows.BreedAttribute.push({
          breedSlug: breed.slug,
          field,
          kind,
          slug,
          position,
          cardinality,
        });
      });
    }
    breed.diseases.forEach((diseaseSlug, position) => {
      rows.BreedDisease.push({ breedSlug: breed.slug, diseaseSlug, position });
    });
    for (const recognition of breed.recognitions) {
      rows.BreedRecognition.push({
        breedSlug: breed.slug,
        kennelClubSlug: recognition.kennelClub,
        groupSlug: recognition.group ?? null,
        status: recognition.status,
        standardNumber: recognition.standardNumber ?? null,
      });
    }
  }

  return rows;
}
