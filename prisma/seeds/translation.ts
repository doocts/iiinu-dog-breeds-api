/**
 * Fills the translation tables from the language columns the seed files still write
 * (`nameEn`, `nameJa`, `kana` …). Every breed, disease, master and kennel club gets one row in
 * every language of LOCALES, with what the language lacks filled from English, so a reader
 * always finds the row of the language it asks for.
 */
import { Prisma } from "@prisma/client";
import { FALLBACK_LOCALE, LOCALES } from "../../shared/types/locales";
import { MASTERS } from "../../shared/types/masters";
import { prisma } from "./client";
import { assignSortOrders, indexHeadingOf, sortKeyOf } from "./collation";

type SourceRow = Record<string, unknown>;

type Ordered = { locale: string; reading: string | null; sortOrder: number; indexHeading: string };

const DISEASE_SOURCE_FIELDS = ["sourceUrl", "sourceTitle", "sourceSiteName"] as const;

/** The suffix of a language's columns: `ja` → `Ja`, `zh-hans` → `ZhHans`. */
const columnSuffixOf = (locale: string): string =>
  locale
    .split("-")
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join("");

/**
 * The value of `field` in `locale`'s column, or null when the row has none. A language may lack
 * its column, but the English one must exist: the rows come untyped, so a misspelled or renamed
 * field would otherwise read as NULL in every language.
 */
function valueIn(row: SourceRow, field: string, locale: string): string | null {
  const englishColumn = `${field}${columnSuffixOf(FALLBACK_LOCALE)}`;
  if (!(englishColumn in row))
    throw new Error(`${String(row.slug ?? row.id)} has no column ${englishColumn} to translate`);
  const value = row[`${field}${columnSuffixOf(locale)}`];
  return typeof value === "string" ? value : null;
}

const filledIn = (row: SourceRow, field: string, locale: string): string | null =>
  valueIn(row, field, locale) ?? valueIn(row, field, FALLBACK_LOCALE);

function nameIn(row: SourceRow, locale: string): string {
  const name = filledIn(row, "name", locale);
  if (name === null) throw new Error(`${String(row.slug)} has no name in ${locale} or English`);
  return name;
}

/** The kana is the Japanese reading; no other language has one in the seed files yet. */
const readingIn = (row: SourceRow, locale: string): string | null =>
  locale === "ja" && typeof row.kana === "string" ? row.kana : null;

/**
 * A table with a kana column sorts Japanese by that column itself, a missing kana first, as
 * `ORDER BY kana` has always sorted the breeds list. Falling back to the name instead would
 * move such a row.
 */
const sortKeyIn = (
  locale: string,
  row: SourceRow,
  translation: { reading: string | null; name: string },
) => (locale === "ja" && "kana" in row ? translation.reading : sortKeyOf(translation));

/**
 * Translates every row into every language and numbers each language's rows in its order.
 * The result lists each row's languages together, rows in the order given.
 */
function orderedTranslations<T extends { locale: string; name: string; reading: string | null }>(
  rows: readonly SourceRow[],
  locales: readonly string[],
  translate: (row: SourceRow, locale: string) => T,
): Array<T & Ordered> {
  const translationsByRow: Array<Array<T & Ordered>> = rows.map(() => []);
  for (const locale of locales) {
    const pairs = rows.map((row) => ({ row, translation: translate(row, locale) }));
    const sortOrders = assignSortOrders(locale, pairs, ({ row, translation }) =>
      sortKeyIn(locale, row, translation),
    );
    pairs.forEach((pair, index) => {
      translationsByRow[index]?.push({
        ...pair.translation,
        sortOrder: sortOrders.get(pair) ?? 0,
        indexHeading: indexHeadingOf(locale, pair.translation),
      });
    });
  }
  return translationsByRow.flat();
}

export function breedTranslationRows(breeds: readonly SourceRow[], locales: readonly string[]) {
  return orderedTranslations(breeds, locales, (breed, locale) => ({
    breedSlug: String(breed.slug),
    locale,
    name: nameIn(breed, locale),
    description: filledIn(breed, "description", locale),
    history: filledIn(breed, "history", locale),
    features: filledIn(breed, "features", locale),
    traits: filledIn(breed, "traits", locale),
    health: filledIn(breed, "health", locale),
    notes: filledIn(breed, "notes", locale),
    origin: filledIn(breed, "origin", locale),
    reading: readingIn(breed, locale),
  }));
}

export function diseaseTranslationRows(diseases: readonly SourceRow[], locales: readonly string[]) {
  return orderedTranslations(diseases, locales, (disease, locale) => {
    // A source is its URL, title and site name together, so English fills it only as a whole.
    const sourceLocale = DISEASE_SOURCE_FIELDS.some(
      (field) => valueIn(disease, field, locale) !== null,
    )
      ? locale
      : FALLBACK_LOCALE;
    return {
      diseaseSlug: String(disease.slug),
      locale,
      name: nameIn(disease, locale),
      description: filledIn(disease, "description", locale),
      reading: readingIn(disease, locale),
      sourceUrl: valueIn(disease, "sourceUrl", sourceLocale),
      sourceTitle: valueIn(disease, "sourceTitle", sourceLocale),
      sourceSiteName: valueIn(disease, "sourceSiteName", sourceLocale),
    };
  });
}

export function aliasTranslationRows(aliases: readonly SourceRow[], locales: readonly string[]) {
  return aliases.flatMap((alias) =>
    locales.flatMap((locale) => {
      const name = filledIn(alias, "name", locale);
      return name === null ? [] : [{ aliasId: Number(alias.id), locale, name }];
    }),
  );
}

/** Rows for the shared Translation table; `model` is the Prisma model the rows belong to. */
export function masterTranslationRows(
  model: string,
  rows: readonly SourceRow[],
  locales: readonly string[],
) {
  return orderedTranslations(rows, locales, (row, locale) => ({
    model,
    slug: String(row.slug),
    locale,
    name: nameIn(row, locale),
    description: filledIn(row, "description", locale),
    reading: readingIn(row, locale),
  }));
}

/**
 * What is wrong with one table's translations: a target without a row in some language, or a
 * row whose target does not exist. The shared Translation table has no foreign key to catch
 * the second.
 */
export function translationCoverageProblems(
  targets: readonly string[],
  translations: ReadonlyArray<{ target: string; locale: string }>,
  locales: readonly string[],
): string[] {
  const existing = new Set(targets);
  const translated = new Set(translations.map(({ target, locale }) => `${target}\u0000${locale}`));
  const missing = targets.flatMap((target) =>
    locales
      .filter((locale) => !translated.has(`${target}\u0000${locale}`))
      .map((locale) => `${target} has no ${locale} translation`),
  );
  const orphans = [...new Set(translations.map(({ target }) => target))]
    .filter((target) => !existing.has(target))
    .map((target) => `${target} has a translation but no row to translate`);
  return [...missing, ...orphans];
}

type FindManyDelegate = { findMany(args: object): Promise<SourceRow[]> };

/** The Prisma delegate and model name of every table the shared Translation table covers. */
const SHARED_TRANSLATION_MODELS = [...MASTERS.map((master) => master.singular), "kennelClub"].map(
  (delegateName) => {
    const model = delegateName.charAt(0).toUpperCase() + delegateName.slice(1);
    if (!(Object.values(Prisma.ModelName) as string[]).includes(model))
      throw new Error(`No Prisma model named ${model}`);
    return {
      model,
      delegate: (prisma as unknown as Record<string, FindManyDelegate>)[delegateName],
    };
  },
);

const BY_ID = { orderBy: { id: "asc" } } as const;

/** Rebuilds the four translation tables from the rows seeded before, then checks them. */
export async function seedTranslations(
  locales: readonly string[] = LOCALES.map((locale) => locale.code),
) {
  console.log(`Seeding translations (${locales.join(", ")})...`);
  await prisma.breedTranslation.deleteMany();
  await prisma.breedAliasTranslation.deleteMany();
  await prisma.diseaseTranslation.deleteMany();
  await prisma.translation.deleteMany();

  const breeds = await prisma.breed.findMany(BY_ID);
  const diseases = await prisma.disease.findMany(BY_ID);
  const aliases = await prisma.breedAlias.findMany(BY_ID);
  await prisma.breedTranslation.createMany({ data: breedTranslationRows(breeds, locales) });
  await prisma.diseaseTranslation.createMany({ data: diseaseTranslationRows(diseases, locales) });
  await prisma.breedAliasTranslation.createMany({ data: aliasTranslationRows(aliases, locales) });

  const sharedTargets: string[] = [];
  for (const { model, delegate } of SHARED_TRANSLATION_MODELS) {
    if (!delegate) throw new Error(`No Prisma delegate for ${model}`);
    const rows = await delegate.findMany(BY_ID);
    sharedTargets.push(...rows.map((row) => `${model}:${String(row.slug)}`));
    await prisma.translation.createMany({ data: masterTranslationRows(model, rows, locales) });
  }

  const problems = [
    ...translationCoverageProblems(
      breeds.map((breed) => breed.slug),
      (await prisma.breedTranslation.findMany({ select: { breedSlug: true, locale: true } })).map(
        ({ breedSlug, locale }) => ({ target: breedSlug, locale }),
      ),
      locales,
    ),
    ...translationCoverageProblems(
      diseases.map((disease) => disease.slug),
      (
        await prisma.diseaseTranslation.findMany({ select: { diseaseSlug: true, locale: true } })
      ).map(({ diseaseSlug, locale }) => ({ target: diseaseSlug, locale })),
      locales,
    ),
    ...translationCoverageProblems(
      sharedTargets,
      (
        await prisma.translation.findMany({ select: { model: true, slug: true, locale: true } })
      ).map(({ model, slug, locale }) => ({ target: `${model}:${slug}`, locale })),
      locales,
    ),
  ];
  if (problems.length > 0)
    throw new Error(`Translations do not match their rows:\n${problems.join("\n")}`);
  console.log("Done: translations seeded and checked.");
}
