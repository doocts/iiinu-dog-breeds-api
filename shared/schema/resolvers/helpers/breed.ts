import type { Prisma, PrismaClient } from "@prisma/client";
import type { SluggedRow } from "../../../types/domain";
import type { LocaleCode } from "../../../types/locales";
import { BREED_FOREIGN_KEY_SELECT } from "../../../types/masters";
import { loadBreedListRelations } from "./breedListRelations";
import { findByIdOrSlug, type LookupArgs } from "./delegates";
import { lookupLogContext } from "./errorLog";
import { selectOf } from "./translation";

/** Breed's own columns in every list row. */
const BREED_LIST_COLUMNS_SELECT = {
  id: true,
  nameEn: true,
  nameJa: true,
  kana: true,
  slug: true,
  isHumanReviewed: true,
  updatedAt: true,
  minWeight: true,
  maxWeight: true,
  minHeight: true,
  maxHeight: true,
  lifeExpectancy: true,
  ...BREED_FOREIGN_KEY_SELECT,
};

/** Long texts of a breed, which a list reads only when the query asks for them. */
export const BREED_LONG_TEXT_FIELDS = [
  "history",
  "features",
  "traits",
  "health",
  "notes",
  "origin",
];

/** Texts that follow the locale: in the translation table, and in `En` and `Ja` columns. */
export const BREED_TEXT_FIELDS = ["description", ...BREED_LONG_TEXT_FIELDS];

/**
 * The `En` and `Ja` columns among `fields`, the deprecated per-language fields. The texts are
 * most of a breed's data, so reading them for every list would multiply what D1 reads.
 */
const languageColumnsSelect = (fields: ReadonlySet<string>): Record<string, true> =>
  selectOf(
    BREED_TEXT_FIELDS.flatMap((field) => [`${field}En`, `${field}Ja`]).filter((column) =>
      fields.has(column),
    ),
  );

/** A breed's English name is searched in every language: the Latin names are what people know. */
const ENGLISH: LocaleCode = "en";

/** The longest filter searched for; the rest is ignored. */
const MAX_FILTER_LENGTH = 100;

/**
 * The breed translations in `locale` that `filter` finds in the name, description or reading,
 * and those of breeds whose English name holds it.
 */
const translationsMatching = (
  locale: LocaleCode,
  filter: string,
): Prisma.BreedTranslationWhereInput => ({
  locale,
  OR: [
    { name: { contains: filter } },
    { description: { contains: filter } },
    { reading: { contains: filter } },
    ...(locale === ENGLISH
      ? []
      : [{ breed: { translations: { some: { locale: ENGLISH, name: { contains: filter } } } } }]),
  ],
});

/**
 * The breeds in `locale`, in its order, with the texts and relations among `fields` (Breed
 * field names). The translations give the order and the filter; the breed rows are read in a
 * query of their own and joined by slug, so the number of queries stays the same however
 * many breeds there are.
 */
export const listBreeds = async (
  prisma: PrismaClient,
  locale: LocaleCode,
  sort?: string,
  filter?: string,
  fields: ReadonlySet<string> = new Set(),
): Promise<SluggedRow[]> => {
  const sanitizedFilter = filter?.trim().slice(0, MAX_FILTER_LENGTH);
  const translationWhere = sanitizedFilter
    ? translationsMatching(locale, sanitizedFilter)
    : { locale };
  const [translations, breeds, addRelations] = await Promise.all([
    prisma.breedTranslation.findMany({
      where: translationWhere,
      orderBy: { sortOrder: sort === "desc" ? "desc" : "asc" },
      select: {
        breedSlug: true,
        name: true,
        reading: true,
        sortOrder: true,
        indexHeading: true,
        ...selectOf(BREED_TEXT_FIELDS.filter((field) => fields.has(field))),
      },
    }),
    prisma.breed.findMany({
      ...(sanitizedFilter && { where: { translations: { some: translationWhere } } }),
      select: { ...BREED_LIST_COLUMNS_SELECT, ...languageColumnsSelect(fields) },
    }),
    loadBreedListRelations(prisma, fields),
  ]);
  const breedBySlug = new Map<string, SluggedRow>(breeds.map((breed) => [breed.slug, breed]));
  return translations.flatMap(({ breedSlug, ...translation }) => {
    const breed = breedBySlug.get(breedSlug);
    return breed ? [addRelations({ ...breed, locale, translation })] : [];
  });
};

export const getBreed = (
  prisma: PrismaClient,
  lookup: LookupArgs,
  locale: LocaleCode,
): Promise<SluggedRow | null> =>
  findByIdOrSlug(
    (id) => prisma.breed.findUnique({ where: { id } }),
    (slug) => prisma.breed.findUnique({ where: { slug } }),
    lookup,
    locale,
    (error) =>
      console.error("[graphql][getBreed] lookup failed", { ...lookupLogContext(lookup), error }),
  );
