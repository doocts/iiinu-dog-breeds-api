/**
 * The rows a set of breeds has in the tables keyed by breed (texts, other names, attribute
 * links, diseases, pictures, recognitions). Each table is read once for the whole set, when a
 * field first asks for it, and grouped by breed in memory: a set of one breed and a page of
 * many cost the same number of statements. A set small enough is read with its slugs bound;
 * a larger one reads the table whole, since D1 takes at most 100 bound values in a statement.
 */
import type { PrismaClient } from "@prisma/client";
import type { LocaleCode } from "../registry/locales";
import { once } from "./once";

export type BreedRow = Awaited<ReturnType<PrismaClient["breed"]["findMany"]>>[number];
export type BreedTranslationRow = Awaited<
  ReturnType<PrismaClient["breedTranslation"]["findMany"]>
>[number];
export type BreedImageRow = Awaited<ReturnType<PrismaClient["breedImage"]["findMany"]>>[number];
export type BreedRecognitionRow = Awaited<
  ReturnType<PrismaClient["breedRecognition"]["findMany"]>
>[number];

/**
 * The date Breed.updatedAt returns: the later of the day the breed's own values changed and
 * the day its text in the language changed (dates as YYYY-MM-DD compare as text).
 */
export const breedUpdatedAt = (breed: BreedRow, text: { updatedAt: string }): string =>
  breed.updatedAt > text.updatedAt ? breed.updatedAt : text.updatedAt;

/** The most breed slugs bound in one statement; a larger set reads the table whole. */
export const MAX_BOUND_BREED_SLUGS = 90;

type AlternativeNameRow = { breedSlug: string; locale: string; name: string };
type TranslationMark = { breedSlug: string; locale: string; isFallback: boolean };

/** The rows of each breed in a set, each table read when first asked for. */
export type BreedRows = Readonly<{
  /** Each breed's texts in one language (its own, or the English copy marked as a fallback). */
  texts: (locale: LocaleCode) => Promise<ReadonlyMap<string, BreedTranslationRow>>;
  /** The languages each breed has a row in, and whether each row is a fallback. */
  translationMarks: () => Promise<ReadonlyMap<string, readonly TranslationMark[]>>;
  /** Each breed's other names in every language, in the data's order. */
  alternativeNames: () => Promise<ReadonlyMap<string, readonly AlternativeNameRow[]>>;
  /** Each breed's attribute slugs by field, in the data's order. */
  attributeLinks: () => Promise<ReadonlyMap<string, ReadonlyMap<string, readonly string[]>>>;
  /** Each breed's disease slugs, in the data's order. */
  diseases: () => Promise<ReadonlyMap<string, readonly string[]>>;
  /** Each breed's pictures, in no particular order. */
  images: () => Promise<ReadonlyMap<string, readonly BreedImageRow[]>>;
  /** Each breed's recognitions, one per kennel club, in no particular order. */
  recognitions: () => Promise<ReadonlyMap<string, readonly BreedRecognitionRow[]>>;
}>;

const groupByBreed = <Row extends { breedSlug: string }>(
  rows: readonly Row[],
): ReadonlyMap<string, readonly Row[]> => {
  const grouped = new Map<string, Row[]>();
  for (const row of rows) {
    const group = grouped.get(row.breedSlug);
    if (group) group.push(row);
    else grouped.set(row.breedSlug, [row]);
  }
  return grouped;
};

/** The rows of the breeds with these (current) slugs. */
export const createBreedRows = (prisma: PrismaClient, slugs: readonly string[]): BreedRows => {
  const unique = [...new Set(slugs)];
  const ofBreeds = unique.length <= MAX_BOUND_BREED_SLUGS ? { breedSlug: { in: unique } } : {};
  const texts = new Map<LocaleCode, () => Promise<ReadonlyMap<string, BreedTranslationRow>>>();
  return Object.freeze({
    texts: (locale) => {
      let read = texts.get(locale);
      if (!read) {
        read = once(async () => {
          const rows = await prisma.breedTranslation.findMany({ where: { ...ofBreeds, locale } });
          return new Map(rows.map((row) => [row.breedSlug, row]));
        });
        texts.set(locale, read);
      }
      return read();
    },
    translationMarks: once(async () =>
      groupByBreed(
        await prisma.breedTranslation.findMany({
          where: ofBreeds,
          select: { breedSlug: true, locale: true, isFallback: true },
        }),
      ),
    ),
    alternativeNames: once(async () =>
      groupByBreed(
        await prisma.breedAlternativeName.findMany({
          where: ofBreeds,
          select: { breedSlug: true, locale: true, name: true },
          orderBy: [{ breedSlug: "asc" }, { locale: "asc" }, { position: "asc" }],
        }),
      ),
    ),
    attributeLinks: once(async () => {
      const links = await prisma.breedAttribute.findMany({
        where: ofBreeds,
        select: { breedSlug: true, field: true, slug: true },
        orderBy: [{ breedSlug: "asc" }, { field: "asc" }, { position: "asc" }],
      });
      const byBreed = new Map<string, Map<string, string[]>>();
      for (const { breedSlug, field, slug } of links) {
        let fields = byBreed.get(breedSlug);
        if (!fields) {
          fields = new Map();
          byBreed.set(breedSlug, fields);
        }
        const values = fields.get(field);
        if (values) values.push(slug);
        else fields.set(field, [slug]);
      }
      return byBreed;
    }),
    diseases: once(async () => {
      const links = await prisma.breedDisease.findMany({
        where: ofBreeds,
        select: { breedSlug: true, diseaseSlug: true },
        orderBy: [{ breedSlug: "asc" }, { position: "asc" }],
      });
      const byBreed = new Map<string, string[]>();
      for (const { breedSlug, diseaseSlug } of links) {
        const values = byBreed.get(breedSlug);
        if (values) values.push(diseaseSlug);
        else byBreed.set(breedSlug, [diseaseSlug]);
      }
      return byBreed;
    }),
    images: once(async () => groupByBreed(await prisma.breedImage.findMany({ where: ofBreeds }))),
    recognitions: once(async () =>
      groupByBreed(await prisma.breedRecognition.findMany({ where: ofBreeds })),
    ),
  });
};

/**
 * The breed with this slug, or with this slug as a former one, in one statement. The current
 * slug wins should a former slug ever equal another breed's current one.
 */
export const findBreed = async (prisma: PrismaClient, slug: string): Promise<BreedRow | null> => {
  const rows = await prisma.breed.findMany({
    where: { OR: [{ slug }, { formerSlugs: { some: { formerSlug: slug } } }] },
    take: 2,
  });
  return rows.find((row) => row.slug === slug) ?? rows[0] ?? null;
};
