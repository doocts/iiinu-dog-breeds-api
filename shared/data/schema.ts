/**
 * The shape of every file under `data/`. One definition gives the loader its types, the checks
 * `pnpm lint:data` runs and the JSON Schemas editors read (`pnpm data:schemas`).
 */
import { z } from "zod";
import { type AttributeKindName, attributeKindByName, BREED_FIELDS } from "../registry/attributes";
import { type LocaleCode, localeByCode } from "../registry/locales";

/**
 * The slugs each file may point at, by kind: an attribute kind (`colors`), `diseases`,
 * `kennel-clubs`, and one kennel club's groups (`kennel-clubs/fci`). A kind left out is checked
 * for the slug pattern only, which is how the JSON Schemas come out before any data exists.
 */
export type SlugSets = Record<string, ReadonlySet<string>>;

export const SLUG_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** The long texts of a breed, each written as a literal block (`|-`). */
export const BREED_TEXT_FIELDS = [
  "description",
  "history",
  "features",
  "traits",
  "health",
  "notes",
  "origin",
] as const;

export const RECOGNITION_STATUSES = [
  "recognized",
  "provisional",
  "foundation-stock",
  "miscellaneous",
] as const;

/** The pictures a breed can have, each `data/breeds/<slug>/images/<view>.png`, in this order. */
export const BREED_IMAGE_VIEWS = ["side", "front"] as const;

export const COUNTRY_KINDS = ["continent", "region", "country", "subdivision"] as const;

const slug = z
  .string()
  .regex(SLUG_PATTERN, "must be a slug: lowercase letters and digits joined by single hyphens");
const date = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, 'must be a date written as "YYYY-MM-DD"')
  .refine((value) => {
    const parsed = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value);
  }, "must be a date on the calendar");
/** A long text, written as a literal block, which keeps any space at either end. */
const text = z
  .string()
  .min(1)
  .regex(/^\S(?:[\s\S]*\S)?$/, "must not start or end with a space or a line break");
/** A name or label: one line, no surrounding spaces, so "Shiba" and "Shiba " cannot both exist. */
const line = z.string().regex(/^\S(?:[^\n\r]*\S)?$/, {
  error: (issue) =>
    issue.input === "" ? "must not be empty" : "must be one line with no spaces at either end",
});
const hexCode = z.string().regex(/^#[0-9a-f]{6}$/, "must be a color written as #rrggbb");

const notInLanguage = (what: string) =>
  z.never({ error: `${what} has no readings in this language` }).optional();

const readingFor = (hasReading: boolean, what: string): z.ZodOptional<z.ZodType<string>> =>
  hasReading ? line.optional() : notInLanguage(what);

const slugReference = (
  slugs: SlugSets,
  key: string,
  label: string,
  file: string,
): z.ZodType<string> => {
  const known = slugs[key];
  if (!known) return slug;
  return z.enum([...known] as [string, ...string[]], {
    error: (issue) =>
      Array.isArray(issue.input)
        ? `takes one ${label}, not a list`
        : `unknown ${label} '${String(issue.input)}'; see ${file}`,
  });
};

const labelOfType = (typeName: string) => typeName.replace(/(?<!^)([A-Z])/g, " $1").toLowerCase();

const attributeReference = (slugs: SlugSets, kindName: AttributeKindName) =>
  slugReference(
    slugs,
    kindName,
    labelOfType(attributeKindByName(kindName).typeName),
    `data/attributes/${kindName}/values.yaml`,
  );

const uniqueList = <T extends z.ZodType<string>>(item: T) =>
  z.array(item).superRefine((items, context) => {
    const seen = new Set<string>();
    items.forEach((value, index) => {
      if (seen.has(value)) {
        context.addIssue({ code: "custom", path: [index], message: `'${value}' is listed twice` });
      }
      seen.add(value);
    });
  });

/** An ordered list of rows with unique slugs, where `parent`, if any, names another row. */
const valueList = <T extends { slug: string; parent?: string | undefined }>(row: z.ZodType<T>) =>
  z.array(row).superRefine((rows, context) => {
    const parentBySlug = new Map<string, string | undefined>();
    rows.forEach((value, index) => {
      if (parentBySlug.has(value.slug)) {
        context.addIssue({
          code: "custom",
          path: [index, "slug"],
          message: `'${value.slug}' is listed twice`,
        });
      }
      parentBySlug.set(value.slug, value.parent);
    });
    rows.forEach((value, index) => {
      if (value.parent === undefined) return;
      if (!parentBySlug.has(value.parent)) {
        context.addIssue({
          code: "custom",
          path: [index, "parent"],
          message: `unknown parent '${value.parent}'; it must be a slug in this file`,
        });
        return;
      }
      // A loop is reported once, at its first row in the file. A row below a loop leads into
      // it without coming back, and is not reported: its own parent is fine.
      const loop = [value.slug];
      for (let ancestor: string | undefined = value.parent; ancestor !== undefined; ) {
        if (ancestor === value.slug) {
          const firstInFile = rows.findIndex((row) => loop.includes(row.slug));
          if (firstInFile === index)
            context.addIssue({
              code: "custom",
              path: [index, "parent"],
              message: `the parents of '${value.slug}' form a loop: ${[...loop, value.slug].join(" → ")}`,
            });
          return;
        }
        if (loop.includes(ancestor)) return;
        loop.push(ancestor);
        ancestor = parentBySlug.get(ancestor);
      }
    });
  });

const range = z
  .strictObject({ min: z.number().positive().optional(), max: z.number().positive().optional() })
  .refine((value) => value.min !== undefined || value.max !== undefined, {
    message: "write min, max or both; leave the key out when neither is known",
  })
  .refine((value) => value.min === undefined || value.max === undefined || value.min <= value.max, {
    message: "min is above max",
  });

const recognitionList = (slugs: SlugSets) =>
  z
    .array(
      z
        .strictObject({
          kennelClub: slugReference(slugs, "kennel-clubs", "kennel club", "data/kennel-clubs/"),
          group: slug.optional(),
          status: z.enum(RECOGNITION_STATUSES),
          standardNumber: line.optional(),
        })
        .superRefine((recognition, context) => {
          const groups = slugs[`kennel-clubs/${recognition.kennelClub}`];
          if (recognition.group === undefined || !groups || groups.has(recognition.group)) return;
          context.addIssue({
            code: "custom",
            path: ["group"],
            message: `unknown ${recognition.kennelClub} group '${recognition.group}'; see data/kennel-clubs/${recognition.kennelClub}/groups.yaml`,
          });
        }),
    )
    .superRefine((recognitions, context) => {
      const seen = new Set<string>();
      recognitions.forEach(({ kennelClub }, index) => {
        if (seen.has(kennelClub)) {
          context.addIssue({
            code: "custom",
            path: [index, "kennelClub"],
            message: `${kennelClub} is listed twice; a breed has one recognition per kennel club`,
          });
        }
        seen.add(kennelClub);
      });
    });

type BreedFieldEntry = (typeof BREED_FIELDS)[number];
type OneField = Extract<BreedFieldEntry, { cardinality: "one" }>["field"];
type ManyField = Extract<BreedFieldEntry, { cardinality: "many" }>["field"];
type AttributeFieldShape = { [Field in OneField]: z.ZodOptional<z.ZodType<string>> } & {
  [Field in ManyField]: z.ZodDefault<z.ZodType<string[]>>;
};

/**
 * A list a file may leave out, which then reads as empty. So a list field added to the registry
 * needs no edit of every file, and a file lists only what it has.
 */
const listOf = <Item extends z.ZodType<string>>(item: Item) => uniqueList(item).default([]);

const attributeFieldShape = (slugs: SlugSets) =>
  Object.fromEntries(
    BREED_FIELDS.map(({ field, kind, cardinality }) => {
      const reference = attributeReference(slugs, kind);
      return [field, cardinality === "one" ? reference.optional() : listOf(reference)];
    }),
  ) as unknown as AttributeFieldShape;

/** `data/breeds/<slug>/breed.yaml`: the values that do not depend on the language. */
export const breedSchema = (slugs: SlugSets) =>
  z.strictObject({
    slug,
    /** Slugs the breed had before, so that links to them still find it. */
    formerSlugs: listOf(slug),
    heightCm: range.optional(),
    weightKg: range.optional(),
    lifeExpectancyYears: z.number().positive().optional(),
    ...attributeFieldShape(slugs),
    diseases: listOf(slugReference(slugs, "diseases", "disease", "data/diseases/values.yaml")),
    recognitions: recognitionList(slugs).default([]),
    updatedAt: date,
  });

const breedTextShape = Object.fromEntries(
  BREED_TEXT_FIELDS.map((field) => [field, text.optional()]),
) as Record<(typeof BREED_TEXT_FIELDS)[number], z.ZodOptional<z.ZodString>>;

/** `data/breeds/<slug>/<tag>.yaml`: a breed's names and texts in one language. */
export const breedLocaleSchema = (locale: LocaleCode) =>
  z.strictObject({
    name: line,
    reading: readingFor(localeByCode(locale).hasReading, "a breed"),
    alternativeNames: listOf(line),
    ...breedTextShape,
    isHumanReviewed: z.boolean(),
    updatedAt: date,
  });

const attributeValueFields = {
  parent: slug.optional(),
  hexCodes: z.array(hexCode).min(1).optional(),
  isoCode: z
    .string()
    .regex(/^[A-Z]{2}(-[A-Z0-9]{1,3})?$/, "must be an ISO 3166 code such as JP or JP-13")
    .optional(),
  countryKind: z.enum(COUNTRY_KINDS).optional(),
};

/** `data/attributes/<kind>/values.yaml`: the values in order; the order is their position. */
export const attributeValuesSchema = (kindName: AttributeKindName) => {
  const kind = attributeKindByName(kindName);
  const allowed = new Set<string>(kind.columns);
  if (kind.isTree) allowed.add("parent");
  const fields = Object.fromEntries(
    Object.entries(attributeValueFields).filter(([field]) => allowed.has(field)),
  ) as typeof attributeValueFields;
  return valueList(z.strictObject({ slug, ...fields }));
};

/** `data/attributes/<kind>/<tag>.yaml`: each value's name in one language, by slug. */
export const attributeLocaleSchema = (kindName: AttributeKindName, locale: LocaleCode) =>
  z.record(
    slug,
    z.strictObject({
      name: line,
      reading: readingFor(
        attributeKindByName(kindName).hasReading && localeByCode(locale).hasReading,
        `the kind ${kindName}`,
      ),
      description: text.optional(),
    }),
  );

/** `data/diseases/values.yaml`: the diseases in order. */
export const diseaseValuesSchema = valueList(z.strictObject({ slug }));

/** `data/diseases/<tag>.yaml`. */
export const diseaseLocaleSchema = (locale: LocaleCode) =>
  z.record(
    slug,
    z.strictObject({
      name: line,
      reading: readingFor(localeByCode(locale).hasReading, "a disease"),
      description: text.optional(),
      source: z.strictObject({ url: z.url(), title: line, publisher: line }).optional(),
    }),
  );

/** `data/kennel-clubs/values.yaml`: the kennel clubs in order, each with a folder of its own. */
export const kennelClubValuesSchema = valueList(z.strictObject({ slug }));

/** `data/kennel-clubs/<club>/club.yaml`. */
export const kennelClubSchema = z.strictObject({
  slug,
  abbreviation: line,
  websiteUrl: z.url({ protocol: /^https$/ }).optional(),
  country: slug.optional(),
});

/** `data/kennel-clubs/<club>/groups.yaml`: the club's groups in order. */
export const kennelClubGroupsSchema = valueList(z.strictObject({ slug, parent: slug.optional() }));

/** `data/kennel-clubs/<club>/<tag>.yaml`. */
export const kennelClubLocaleSchema = z.strictObject({
  name: line,
  groups: z.record(slug, z.strictObject({ name: line, description: text.optional() })),
});

/** `data/locales/<tag>.yaml`: the words the API puts together for a language. */
export const localeWordsSchema = z.strictObject({
  /** The language's name in itself, such as 日本語. */
  endonym: line,
  imageViews: z.strictObject(
    Object.fromEntries(BREED_IMAGE_VIEWS.map((view) => [view, line])) as Record<
      BreedImageView,
      typeof line
    >,
  ),
  imageAlt: line,
});

export type BreedFile = z.infer<ReturnType<typeof breedSchema>>;
export type BreedLocaleFile = z.infer<ReturnType<typeof breedLocaleSchema>>;
export type AttributeValue = z.infer<ReturnType<typeof attributeValuesSchema>>[number];
export type AttributeLocaleEntry = z.infer<ReturnType<typeof attributeLocaleSchema>>[string];
export type DiseaseValue = z.infer<typeof diseaseValuesSchema>[number];
export type DiseaseLocaleEntry = z.infer<ReturnType<typeof diseaseLocaleSchema>>[string];
export type KennelClubFile = z.infer<typeof kennelClubSchema>;
export type KennelClubGroupValue = z.infer<typeof kennelClubGroupsSchema>[number];
export type KennelClubLocaleFile = z.infer<typeof kennelClubLocaleSchema>;
export type LocaleWords = z.infer<typeof localeWordsSchema>;
export type RecognitionStatus = (typeof RECOGNITION_STATUSES)[number];
export type CountryKind = (typeof COUNTRY_KINDS)[number];
export type BreedImageView = (typeof BREED_IMAGE_VIEWS)[number];
