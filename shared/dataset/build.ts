/**
 * Turns the data that loadSourceData read into the dataset's rows (rows.ts), and gives them their
 * version. Node only: the Worker reads the rows this builds from the file `pnpm data:build`
 * writes, and Node builds them when it starts.
 */
import { createHash } from "node:crypto";
import { assignSortOrders, indexHeadingOf } from "../collation";
import type { SourceBreedImage, SourceData, Translations } from "../data/load";
import { ATTRIBUTE_KINDS, BREED_FIELDS } from "../registry/attributes";
import { DEFAULT_LOCALE, LOCALES, type LocaleCode } from "../registry/locales";
import type { Dataset, DatasetRows } from "./rows";

export const IMAGE_CONTENT_TYPE = "image/png";

/**
 * A picture's path on the image host: `breeds/<slug>/<view>.<contentHash>.png`. The hash of the
 * bytes is in the path because the host lets browsers keep a picture for a year: a replaced
 * picture gets a new URL instead of staying stale under the old one. The release uploads each
 * picture under this same path (worker/scripts/images.ts), before the Worker that returns it.
 */
export const breedImagePath = (
  breedSlug: string,
  { view, contentHash }: Pick<SourceBreedImage, "view" | "contentHash">,
): string => `breeds/${breedSlug}/${view}.${contentHash}.png`;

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

export function buildRows(data: SourceData): DatasetRows {
  const rows: DatasetRows = {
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
    values.forEach((value, position) => {
      rows.Attribute.push({
        kind,
        slug: value.slug,
        parentSlug: value.parent ?? null,
        position,
        hexCodes: value.hexCodes ?? null,
        isoCode: value.isoCode ?? null,
        countryKind: value.countryKind ?? null,
      });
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
    club.groups.forEach((group, position) => {
      rows.KennelClubGroup.push({
        kennelClubSlug: club.slug,
        slug: group.slug,
        parentSlug: group.parent ?? null,
        position,
      });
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
    });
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
    for (const formerSlug of breed.formerSlugs) {
      rows.BreedFormerSlug.push({ formerSlug, breedSlug: breed.slug });
    }
    for (const image of breed.images) {
      rows.BreedImage.push({
        breedSlug: breed.slug,
        view: image.view,
        path: breedImagePath(breed.slug, image),
        width: image.width,
        height: image.height,
        contentType: IMAGE_CONTENT_TYPE,
      });
    }
    for (const { field } of BREED_FIELDS) {
      const value: string | string[] | undefined = breed[field];
      const slugs = value === undefined ? [] : typeof value === "string" ? [value] : value;
      slugs.forEach((slug, position) => {
        rows.BreedAttribute.push({ breedSlug: breed.slug, field, slug, position });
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

/** The version of rows whose JSON is `rowsJson`: the first 16 hex characters of its SHA-256. */
export const datasetVersion = (rowsJson: string): string =>
  createHash("sha256").update(rowsJson).digest("hex").slice(0, 16);

/** The dataset of `data`, built at `builtAt`. */
export function buildDataset(data: SourceData, builtAt: Date): Dataset {
  const rows = buildRows(data);
  return { version: datasetVersion(JSON.stringify(rows)), builtAt: builtAt.toISOString(), rows };
}
