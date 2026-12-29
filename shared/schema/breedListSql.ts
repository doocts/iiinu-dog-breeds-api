/**
 * The one statement the breed list sends: what every breed is ordered, filtered and searched by
 * in one language. The list reads it whole and works in memory (breedList.ts), and the value
 * cache keeps it per isolate, so a warm Worker answers any filter, search and page without
 * D1. Filtering in SQL instead would read every breed's translation, and the link rows a
 * filter names, on every request, and would bind a value per slug: a continent's countries
 * alone pass D1's limit of 100 bound values.
 */
import type { PrismaClient } from "@prisma/client";
import { DEFAULT_LOCALE, type LocaleCode } from "../registry/locales";
import type { BreedRow } from "./breedRows";

/** A breed with what the list needs of it in one language. */
export type BreedListRow = Readonly<{
  breed: BreedRow;
  /** The breed's place in the language's order, from 1. */
  sortOrder: number;
  name: string;
  reading: string | null;
  isHumanReviewed: boolean;
  /** The day the language's text last changed, as YYYY-MM-DD. */
  textUpdatedAt: string;
  /** The English name, which a search in any language matches. */
  englishName: string;
  /** The breed's other names in the language, in no particular order. */
  alternativeNames: readonly string[];
}>;

type RawRow = {
  slug: string;
  heightMin: number | null;
  heightMax: number | null;
  weightMin: number | null;
  weightMax: number | null;
  lifeExpectancy: number | null;
  updatedAt: string;
  sortOrder: number | bigint;
  name: string;
  reading: string | null;
  isHumanReviewed: boolean | number | bigint;
  textUpdatedAt: string;
  englishName: string;
  alternativeNames: string;
};

/** Every breed with its keys in `locale`, in the language's order. */
export const readBreedList = async (
  prisma: PrismaClient,
  locale: LocaleCode,
): Promise<BreedListRow[]> => {
  // Each language has a row for every breed (an English copy where it has no text), so the
  // inner joins keep every breed.
  const rows = await prisma.$queryRaw<RawRow[]>`
    SELECT
      b."slug", b."heightMin", b."heightMax", b."weightMin", b."weightMax",
      b."lifeExpectancy", b."updatedAt",
      t."sortOrder", t."name", t."reading", t."isHumanReviewed",
      t."updatedAt" AS "textUpdatedAt",
      e."name" AS "englishName",
      (
        SELECT json_group_array(a."name") FROM "BreedAlternativeName" AS a
        WHERE a."breedSlug" = b."slug" AND a."locale" = t."locale"
      ) AS "alternativeNames"
    FROM "Breed" AS b
    JOIN "BreedTranslation" AS t ON t."breedSlug" = b."slug" AND t."locale" = ${locale}
    JOIN "BreedTranslation" AS e ON e."breedSlug" = b."slug" AND e."locale" = ${DEFAULT_LOCALE}
    ORDER BY t."sortOrder"
  `;
  return rows.map((row) => ({
    breed: {
      slug: row.slug,
      heightMin: row.heightMin,
      heightMax: row.heightMax,
      weightMin: row.weightMin,
      weightMax: row.weightMax,
      lifeExpectancy: row.lifeExpectancy,
      updatedAt: row.updatedAt,
    },
    sortOrder: Number(row.sortOrder),
    name: row.name,
    reading: row.reading,
    // SQLite stores booleans as 0 and 1, and a raw read may hand them back as numbers.
    isHumanReviewed: Number(row.isHumanReviewed) === 1,
    textUpdatedAt: row.textUpdatedAt,
    englishName: row.englishName,
    alternativeNames: JSON.parse(row.alternativeNames) as string[],
  }));
};
