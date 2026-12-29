/**
 * The rows breeds have in the tables keyed by breed (headings and texts, other names, attribute
 * links, diseases, pictures, recognitions), read for sets of breeds and grouped by breed in
 * memory. One loader serves a request: every set asked for in the same turn of the event loop
 * (the breeds of one page, of every connection in a list, of aliased \`breed\` fields) is read
 * together, one statement per table, when a field first asks for that table. The slugs go in as
 * one JSON value (\`json_each\`), so a statement binds one or two values for any number of
 * breeds (D1 takes at most 100) and reads only those breeds' rows.
 */
import type { PrismaClient } from "@prisma/client";
import type { LocaleCode } from "../registry/locales";
import type { NodeValue } from "./module";
import type { Reference } from "./reference";

export type BreedRow = Awaited<ReturnType<PrismaClient["breed"]["findMany"]>>[number];
export type BreedImageRow = Awaited<ReturnType<PrismaClient["breedImage"]["findMany"]>>[number];
export type BreedRecognitionRow = Awaited<
  ReturnType<PrismaClient["breedRecognition"]["findMany"]>
>[number];

/**
 * What a resolver returns for a breed: its row, the rows of its set and its language. Here
 * rather than in breed.ts, so that the list (breedList.ts) can make one without importing the
 * schema modules, which import the list.
 */
export type BreedView = NodeValue &
  Readonly<{ breed: BreedRow; rows: BreedRows; reference: Reference }>;

/** A breed as resolvers return it. `rows` must cover the breed's slug. */
export const breedView = (breed: BreedRow, rows: BreedRows, reference: Reference): BreedView => ({
  typeName: "Breed",
  breed,
  rows,
  reference,
});

/** A breed's short values in one language: what a list shows and marks it with. */
export type BreedHeadingRow = Readonly<{
  breedSlug: string;
  name: string;
  reading: string | null;
  indexHeading: string;
  isFallback: boolean;
  isHumanReviewed: boolean;
  /** The day the language's text last changed, as YYYY-MM-DD. */
  updatedAt: string;
}>;

/** A breed's long texts in one language. */
export type BreedTextRow = Readonly<{
  breedSlug: string;
  description: string | null;
  history: string | null;
  features: string | null;
  traits: string | null;
  health: string | null;
  notes: string | null;
  origin: string | null;
}>;

/**
 * The date Breed.updatedAt returns: the later of the day the breed's own values changed and
 * the day its text in the language changed (dates as YYYY-MM-DD compare as text).
 */
export const breedUpdatedAt = (breed: BreedRow, text: { updatedAt: string }): string =>
  breed.updatedAt > text.updatedAt ? breed.updatedAt : text.updatedAt;

type AlternativeNameRow = { breedSlug: string; locale: string; name: string };
type TranslationMark = { breedSlug: string; locale: string; isFallback: boolean };

/** The rows of each breed in a set, each table read when first asked for. */
export type BreedRows = Readonly<{
  /** Each breed's short values in one language (its own, or the English copy marked as a fallback). */
  headings: (locale: LocaleCode) => Promise<ReadonlyMap<string, BreedHeadingRow>>;
  /** Each breed's long texts in one language (its own, or the English ones in a fallback). */
  texts: (locale: LocaleCode) => Promise<ReadonlyMap<string, BreedTextRow>>;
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

/** SQLite stores booleans as 0 and 1, and a raw read hands them back as numbers or booleans. */
const isTrue = (value: unknown) => Number(value) === 1;

/** Rows in the data's order: by `position`, which counts within each breed (and field). */
const byPosition = <Row extends { position: unknown }>(rows: Row[]): Row[] =>
  rows.sort((a, b) => Number(a.position) - Number(b.position));

type ReadOf<Value> = (slugsJson: string) => Promise<ReadonlyMap<string, Value>>;

/**
 * One table's rows for a request. Slugs asked for in the same turn are read in one batch, and
 * a slug is read at most once.
 */
const createTable = <Value>(read: ReadOf<Value>) => {
  const values = new Map<string, Value>();
  const readOf = new Map<string, Promise<void>>();
  let batch: { slugs: Set<string>; done: Promise<void> } | null = null;

  const startBatch = () => {
    const slugs = new Set<string>();
    // A timer, not a microtask: GraphQL resolves the fields of sibling values through several
    // promise hops, and a timer runs only after every one of them has asked for its slugs.
    const done = new Promise<void>((resolve, reject) => {
      setTimeout(() => {
        batch = null;
        read(JSON.stringify([...slugs]))
          .then((rows) => {
            for (const [slug, value] of rows) values.set(slug, value);
          })
          .then(resolve, reject);
      }, 0);
    });
    return { slugs, done };
  };

  return (slugs: readonly string[]): Promise<ReadonlyMap<string, Value>> => {
    const waits = new Set<Promise<void>>();
    for (const slug of slugs) {
      let done = readOf.get(slug);
      if (!done) {
        batch ??= startBatch();
        batch.slugs.add(slug);
        done = batch.done;
        readOf.set(slug, done);
      }
      waits.add(done);
    }
    return Promise.all(waits).then(() => values);
  };
};

/** Hands out the rows of sets of breeds for one request, reading each table in batches. */
export type BreedRowsLoader = (slugs: readonly string[]) => BreedRows;

export const createBreedRowsLoader = (prisma: PrismaClient): BreedRowsLoader => {
  const perLocale = <Value>(read: (locale: LocaleCode) => ReadOf<Value>) => {
    const tables = new Map<LocaleCode, ReturnType<typeof createTable<Value>>>();
    return (locale: LocaleCode) => {
      let table = tables.get(locale);
      if (!table) {
        table = createTable(read(locale));
        tables.set(locale, table);
      }
      return table;
    };
  };

  const headings = perLocale((locale) => async (slugs) => {
    const rows = await prisma.$queryRaw<Record<string, unknown>[]>`
      SELECT "breedSlug", "name", "reading", "indexHeading", "isFallback", "isHumanReviewed",
        "updatedAt"
      FROM "BreedTranslation"
      WHERE "locale" = ${locale} AND "breedSlug" IN (SELECT value FROM json_each(${slugs}))
    `;
    return new Map(
      rows.map((row) => [
        row.breedSlug as string,
        {
          ...(row as Omit<BreedHeadingRow, "isFallback" | "isHumanReviewed">),
          isFallback: isTrue(row.isFallback),
          isHumanReviewed: isTrue(row.isHumanReviewed),
        },
      ]),
    );
  });
  const texts = perLocale((locale) => async (slugs) => {
    const rows = await prisma.$queryRaw<BreedTextRow[]>`
      SELECT "breedSlug", "description", "history", "features", "traits", "health", "notes",
        "origin"
      FROM "BreedTranslation"
      WHERE "locale" = ${locale} AND "breedSlug" IN (SELECT value FROM json_each(${slugs}))
    `;
    return new Map(rows.map((row) => [row.breedSlug, row]));
  });
  const marks = createTable(async (slugs) => {
    const rows = await prisma.$queryRaw<
      { breedSlug: string; locale: string; isFallback: unknown }[]
    >`
      SELECT "breedSlug", "locale", "isFallback" FROM "BreedTranslation"
      WHERE "breedSlug" IN (SELECT value FROM json_each(${slugs}))
    `;
    return groupByBreed(rows.map((row) => ({ ...row, isFallback: isTrue(row.isFallback) })));
  });
  // The link tables are keyed by breed and slug, not by position, so SQL would sort them in a
  // temporary B-tree, which D1 counts as reading every row twice; they are sorted here instead.
  const alternativeNames = createTable(async (slugs) =>
    groupByBreed(
      byPosition(
        await prisma.$queryRaw<(AlternativeNameRow & { position: unknown })[]>`
          SELECT "breedSlug", "locale", "name", "position" FROM "BreedAlternativeName"
          WHERE "breedSlug" IN (SELECT value FROM json_each(${slugs}))
        `,
      ).map(({ breedSlug, locale, name }) => ({ breedSlug, locale, name })),
    ),
  );
  const attributeLinks = createTable(async (slugs) => {
    const links = byPosition(
      await prisma.$queryRaw<
        { breedSlug: string; field: string; slug: string; position: unknown }[]
      >`
        SELECT "breedSlug", "field", "slug", "position" FROM "BreedAttribute"
        WHERE "breedSlug" IN (SELECT value FROM json_each(${slugs}))
      `,
    );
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
  });
  const diseases = createTable(async (slugs) => {
    const links = byPosition(
      await prisma.$queryRaw<{ breedSlug: string; diseaseSlug: string; position: unknown }[]>`
        SELECT "breedSlug", "diseaseSlug", "position" FROM "BreedDisease"
        WHERE "breedSlug" IN (SELECT value FROM json_each(${slugs}))
      `,
    );
    const byBreed = new Map<string, string[]>();
    for (const { breedSlug, diseaseSlug } of links) {
      const values = byBreed.get(breedSlug);
      if (values) values.push(diseaseSlug);
      else byBreed.set(breedSlug, [diseaseSlug]);
    }
    return byBreed;
  });
  const images = createTable(async (slugs) =>
    groupByBreed(
      (
        await prisma.$queryRaw<BreedImageRow[]>`
          SELECT "breedSlug", "view", "path", "width", "height", "contentType" FROM "BreedImage"
          WHERE "breedSlug" IN (SELECT value FROM json_each(${slugs}))
        `
      ).map((row) => ({ ...row, width: Number(row.width), height: Number(row.height) })),
    ),
  );
  const recognitions = createTable(async (slugs) =>
    groupByBreed(
      await prisma.$queryRaw<BreedRecognitionRow[]>`
        SELECT "breedSlug", "kennelClubSlug", "groupSlug", "status", "standardNumber"
        FROM "BreedRecognition"
        WHERE "breedSlug" IN (SELECT value FROM json_each(${slugs}))
      `,
    ),
  );

  return (slugs) => {
    const unique = [...new Set(slugs)];
    // Every field of every breed of the set asks for its table, so the set asks each table
    // once: asking walks all the set's slugs, which per field would be the page size squared.
    const perSet = <Value>(read: (slugs: readonly string[]) => Promise<Value>) => {
      let value: Promise<Value> | undefined;
      return () => {
        value ??= read(unique);
        return value;
      };
    };
    const perSetAndLocale = <Value>(
      read: (locale: LocaleCode) => (slugs: readonly string[]) => Promise<Value>,
    ) => {
      const values = new Map<LocaleCode, Promise<Value>>();
      return (locale: LocaleCode) => {
        let value = values.get(locale);
        if (!value) {
          value = read(locale)(unique);
          values.set(locale, value);
        }
        return value;
      };
    };
    return Object.freeze({
      headings: perSetAndLocale(headings),
      texts: perSetAndLocale(texts),
      translationMarks: perSet(marks),
      alternativeNames: perSet(alternativeNames),
      attributeLinks: perSet(attributeLinks),
      diseases: perSet(diseases),
      images: perSet(images),
      recognitions: perSet(recognitions),
    });
  };
};

/** Finds breeds by slug, current or former, for one request. */
export type BreedLookup = (slug: string) => Promise<BreedRow | null>;

/**
 * Every slug asked for in the same turn (aliased `breed` and `node` fields) is looked up in one
 * statement, by the Breed key and the BreedFormerSlug key, so it reads the breeds found and
 * nothing else. The current slug wins should a former slug ever equal another breed's current
 * one.
 */
export const createBreedLookup = (prisma: PrismaClient): BreedLookup => {
  const table = createTable<BreedRow>(async (slugs) => {
    const rows = await prisma.$queryRaw<(BreedRow & { asked: string; isCurrent: unknown })[]>`
      SELECT "slug" AS "asked", 1 AS "isCurrent", "slug", "heightMin", "heightMax", "weightMin",
        "weightMax", "lifeExpectancy", "updatedAt"
      FROM "Breed"
      WHERE "slug" IN (SELECT value FROM json_each(${slugs}))
      UNION ALL
      SELECT f."formerSlug", 0, b."slug", b."heightMin", b."heightMax", b."weightMin",
        b."weightMax", b."lifeExpectancy", b."updatedAt"
      FROM "BreedFormerSlug" f JOIN "Breed" b ON b."slug" = f."breedSlug"
      WHERE f."formerSlug" IN (SELECT value FROM json_each(${slugs}))
    `;
    const found = new Map<string, BreedRow>();
    for (const { asked, isCurrent, ...breed } of rows)
      if (isTrue(isCurrent) || !found.has(asked)) found.set(asked, breed);
    return found;
  });
  return async (slug) => (await table([slug])).get(slug) ?? null;
};
