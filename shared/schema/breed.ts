/**
 * Breed: one breed with its texts, attribute values, diseases and pictures, found by slug or
 * by id. A breed's rows come from a BreedRows of the set it was found in (breedRows.ts); the
 * attribute values and diseases come from the reference data, in the language of the root
 * field.
 */
import type { BREED_IMAGE_VIEWS, BREED_TEXT_FIELDS } from "../data/schema";
import { attributeKindByName, BREED_FIELDS } from "../registry/attributes";
import { LOCALES, type LocaleCode } from "../registry/locales";
import { attributeView, kindIndex } from "./attributes";
import {
  type BreedHeadingRow,
  type BreedTextRow,
  type BreedView,
  breedUpdatedAt,
  breedView,
  findBreed,
} from "./breedRows";
import type { GraphqlContext } from "./context";
import { diseaseView } from "./diseases";
import { enumNameOf, enumResolver } from "./enums";
import { encodeId } from "./ids";
import { imageAlt, imageUrl } from "./images";
import { LOCALE_ARGUMENT, type NodeLoader, type SchemaModule } from "./module";

const TYPE_NAME = "Breed";

export type { BreedView };

const TEXT_FIELDS = [
  "description",
  "history",
  "features",
  "traits",
  "health",
  "notes",
  "origin",
] as const satisfies typeof BREED_TEXT_FIELDS;

const TEXT_DESCRIPTIONS: Record<(typeof TEXT_FIELDS)[number], string> = {
  description: "An overview of the breed",
  history: "Where the breed comes from and how it developed",
  features: "What the breed looks like",
  traits: "The breed's temperament and how it behaves",
  health: "The breed's health and the care it needs",
  notes: "Anything else worth knowing about the breed",
  origin: "Where the breed's name comes from",
};

/** In the order `images` lists them. */
const IMAGE_VIEWS = ["side", "front"] as const satisfies typeof BREED_IMAGE_VIEWS;
type ImageView = (typeof IMAGE_VIEWS)[number];

const IMAGE_VIEW_DESCRIPTIONS: Record<ImageView, string> = {
  side: "The breed seen from the side.",
  front: "The breed seen from the front.",
};

const textFieldTypeDefs = (inLanguage: string) =>
  TEXT_FIELDS.map(
    (field) => `
    "${TEXT_DESCRIPTIONS[field]}, ${inLanguage}. Null when the breed has none, never an empty text."
    ${field}: String`,
  ).join("");

const attributeFieldTypeDefs = BREED_FIELDS.map(({ field, kind, cardinality, description }) => {
  const { typeName } = attributeKindByName(kind);
  return cardinality === "one"
    ? `
    "${description} Null when it has not been recorded; the value \`unknown\` means it was looked into and is not known."
    ${field}: ${typeName}`
    : `
    "${description} In the data's order; empty when none has been recorded."
    ${field}: [${typeName}!]!`;
}).join("");

const breedTypeDefs = /* GraphQL */ `
  "A dog breed."
  type Breed implements Node {
    "An opaque global id, which \`node\` takes, made from the type and the slug. It changes when the slug changes; an id made from a former slug still finds the breed."
    id: ID!
    "The key of the breed in the data and in URLs. A breed whose slug changed is still found by its former slug, and returns this one."
    slug: String!
    "The breed's name in the language asked for, or the English one where the breed has no texts in it (see \`isFallback\`)."
    name: String!
    "What the name is read as in the language asked for, such as its kana in Japanese. Null in languages without readings."
    reading: String
    "The heading an alphabetical index lists the breed under in the language asked for, such as カ or K."
    indexHeading: String!
    "Other names of the breed, in the data's order. Each language has its own: a language without names of its own has none, never the English ones."
    alternativeNames(
      "The languages to return the names of, in that order. By default, the language asked for."
      locales: [Locale!]
    ): [AlternativeName!]!
    ${textFieldTypeDefs("in the language asked for")}
    ${attributeFieldTypeDefs}
    "The health conditions the breed is prone to, in the data's order."
    diseases: [Disease!]!
    "The breed's pictures, side view first. Empty when it has none."
    images: [BreedImage!]!
    "The breed's picture from one view, or null when it has none from it."
    image("The view of the picture." view: ImageView! = SIDE): BreedImage
    "The height at the withers, in centimeters. Null when neither end is known; either end alone can be null."
    heightCm: FloatRange
    "The weight, in kilograms. Null when neither end is known; either end alone can be null."
    weightKg: FloatRange
    "A typical life expectancy, in years, or null when it is not known."
    lifeExpectancyYears: Float
    "True when a person has read the breed's texts in the language asked for. A fallback carries the mark of the English texts."
    isHumanReviewed: Boolean!
    "The day the breed last changed in the language asked for: the later of the day its values that do not depend on the language changed and the day its texts in the language changed (a fallback's texts are the English ones). \`BreedTranslation.updatedAt\` has the texts' own day."
    updatedAt: Date!
    "The languages the breed has its own texts in. In any other language it returns the English texts."
    translatedLocales: [Locale!]!
    "True when the texts returned are the English ones, because the breed has none in the language asked for."
    isFallback: Boolean!
    "The breed's texts in each language named, in that order, or in every language when none is named."
    translations("The languages to return, in the order to return them." locales: [Locale!]): [BreedTranslation!]!
  }

  "A name a breed is also known by, in one language."
  type AlternativeName {
    "The name."
    name: String!
    "The language of the name."
    locale: Locale!
  }

  "A range of measurements. Either end is null when it is not known."
  type FloatRange {
    "The low end of the range, or null when it is not known."
    min: Float
    "The high end of the range, or null when it is not known."
    max: Float
  }

  "The view a picture of a breed shows."
  enum ImageView {
    ${IMAGE_VIEWS.map((view) => `"${IMAGE_VIEW_DESCRIPTIONS[view]}" ${enumNameOf(view)}`).join("\n    ")}
  }

  "A picture of a breed."
  type BreedImage {
    "The view the picture shows."
    view: ImageView!
    "Where the picture can be downloaded."
    url: URL!
    "The width of the picture, in pixels."
    width: Int!
    "The height of the picture, in pixels."
    height: Int!
    "The media type of the picture, such as image/png."
    contentType: String!
    "A text alternative for the picture in the language asked for: the breed's name and the view."
    alt: String!
  }

  "A breed's texts in one language."
  type BreedTranslation {
    "The language of these texts."
    locale: Locale!
    "True when the breed has no texts in this language and these are the English ones."
    isFallback: Boolean!
    "The breed's name in this language."
    name: String!
    "What the name is read as in this language. Null in languages without readings."
    reading: String
    "The heading an alphabetical index lists the breed under in this language."
    indexHeading: String!
    ${textFieldTypeDefs("in this language")}
    "True when a person has read these texts. A fallback carries the mark of the English texts."
    isHumanReviewed: Boolean!
    "The day these texts last changed. A fallback carries the date of the English texts."
    updatedAt: Date!
  }

  extend type Query {
    "The breed with this slug, or with this slug before it changed, or null when there is none."
    breed("The breed's slug, current or former." slug: String!, ${LOCALE_ARGUMENT}): Breed
  }
`;

/** A breed's row in a language; every breed has one in every language. */
const rowIn = async <Row>(
  view: BreedView,
  rows: Promise<ReadonlyMap<string, Row>>,
  locale: LocaleCode,
): Promise<Row> => {
  const row = (await rows).get(view.breed.slug);
  // A missing one is a broken load.
  if (!row) throw new Error(`Breed ${view.breed.slug} has no text in ${locale}`);
  return row;
};

const headingIn = (view: BreedView, locale: LocaleCode): Promise<BreedHeadingRow> =>
  rowIn(view, view.rows.headings(locale), locale);
const textsIn = (view: BreedView, locale: LocaleCode): Promise<BreedTextRow> =>
  rowIn(view, view.rows.texts(locale), locale);

const heading = (view: BreedView) => headingIn(view, view.reference.locale);
const texts = (view: BreedView) => textsIn(view, view.reference.locale);

/** A breed's texts in one language, as BreedTranslation resolves them, read field by field. */
type TranslationView = Readonly<{ breed: BreedView; locale: LocaleCode }>;

const translationResolvers = {
  locale: ({ locale }: TranslationView) => locale,
  isFallback: async ({ breed, locale }: TranslationView) =>
    (await headingIn(breed, locale)).isFallback,
  name: async ({ breed, locale }: TranslationView) => (await headingIn(breed, locale)).name,
  reading: async ({ breed, locale }: TranslationView) => (await headingIn(breed, locale)).reading,
  indexHeading: async ({ breed, locale }: TranslationView) =>
    (await headingIn(breed, locale)).indexHeading,
  isHumanReviewed: async ({ breed, locale }: TranslationView) =>
    (await headingIn(breed, locale)).isHumanReviewed,
  updatedAt: async ({ breed, locale }: TranslationView) =>
    (await headingIn(breed, locale)).updatedAt,
  ...Object.fromEntries(
    TEXT_FIELDS.map((field) => [
      field,
      async ({ breed, locale }: TranslationView) => (await textsIn(breed, locale))[field],
    ]),
  ),
};

type ImageValue = Readonly<{
  view: ImageView;
  url: string;
  width: number;
  height: number;
  contentType: string;
  alt: string;
}>;

const images = async (view: BreedView, context: GraphqlContext): Promise<ImageValue[]> => {
  const rows = (await view.rows.images()).get(view.breed.slug) ?? [];
  if (rows.length === 0) return [];
  const [{ name }, locales] = await Promise.all([heading(view), context.reader.locales()]);
  const words = locales.find((locale) => locale.code === view.reference.locale);
  if (!words) throw new Error(`No words for ${view.reference.locale} were read`);
  const viewWords: Record<ImageView, string> = {
    side: words.imageViewSide,
    front: words.imageViewFront,
  };
  return IMAGE_VIEWS.flatMap((imageView) => {
    const row = rows.find((candidate) => candidate.view === imageView);
    if (!row) return [];
    return [
      {
        view: imageView,
        url: imageUrl(row.path),
        width: row.width,
        height: row.height,
        contentType: row.contentType,
        alt: imageAlt(words.imageAltTemplate, name, viewWords[imageView]),
      },
    ];
  });
};

const range = (min: number | null, max: number | null) =>
  min === null && max === null ? null : { min, max };

const attributeResolvers = Object.fromEntries(
  BREED_FIELDS.map(({ field, kind, cardinality }) => {
    const kindEntry = attributeKindByName(kind);
    const resolve = async (view: BreedView) => {
      const slugs = (await view.rows.attributeLinks()).get(view.breed.slug)?.get(field) ?? [];
      if (slugs.length === 0) return cardinality === "one" ? null : [];
      const index = await kindIndex(view.reference, kind);
      const values = slugs.flatMap((slug) => {
        const entry = index.bySlug.get(slug);
        return entry ? [attributeView(kindEntry, entry, view.reference)] : [];
      });
      return cardinality === "one" ? (values[0] ?? null) : values;
    };
    return [field, resolve];
  }),
);

const uniqueLocales = (locales: readonly LocaleCode[]) => [...new Set(locales)];

const breedResolvers = {
  id: (view: BreedView) => encodeId(TYPE_NAME, view.breed.slug),
  slug: (view: BreedView) => view.breed.slug,
  name: async (view: BreedView) => (await heading(view)).name,
  reading: async (view: BreedView) => (await heading(view)).reading,
  indexHeading: async (view: BreedView) => (await heading(view)).indexHeading,
  alternativeNames: async (view: BreedView, { locales }: { locales?: LocaleCode[] | null }) => {
    const names = (await view.rows.alternativeNames()).get(view.breed.slug) ?? [];
    return uniqueLocales(locales ?? [view.reference.locale]).flatMap((locale) =>
      names.filter((row) => row.locale === locale).map(({ name }) => ({ name, locale })),
    );
  },
  ...Object.fromEntries(
    TEXT_FIELDS.map((field) => [field, async (view: BreedView) => (await texts(view))[field]]),
  ),
  ...attributeResolvers,
  diseases: async (view: BreedView) => {
    const slugs = (await view.rows.diseases()).get(view.breed.slug) ?? [];
    if (slugs.length === 0) return [];
    const index = await view.reference.diseases();
    return slugs.flatMap((slug) => {
      const entry = index.bySlug.get(slug);
      return entry ? [diseaseView(entry, view.reference)] : [];
    });
  },
  images: (view: BreedView, _args: unknown, context: GraphqlContext) => images(view, context),
  image: async (view: BreedView, { view: wanted }: { view: ImageView }, context: GraphqlContext) =>
    (await images(view, context)).find((image) => image.view === wanted) ?? null,
  heightCm: (view: BreedView) => range(view.breed.heightMin, view.breed.heightMax),
  weightKg: (view: BreedView) => range(view.breed.weightMin, view.breed.weightMax),
  lifeExpectancyYears: (view: BreedView) => view.breed.lifeExpectancy,
  isHumanReviewed: async (view: BreedView) => (await heading(view)).isHumanReviewed,
  updatedAt: async (view: BreedView) => breedUpdatedAt(view.breed, await heading(view)),
  translatedLocales: async (view: BreedView) => {
    const marks = (await view.rows.translationMarks()).get(view.breed.slug) ?? [];
    return LOCALES.filter(({ code }) =>
      marks.some((mark) => mark.locale === code && !mark.isFallback),
    ).map(({ code }) => code);
  },
  isFallback: async (view: BreedView) => (await heading(view)).isFallback,
  translations: (view: BreedView, { locales }: { locales?: LocaleCode[] | null }) =>
    uniqueLocales(locales ?? LOCALES.map(({ code }) => code)).map(
      (locale): TranslationView => ({ breed: view, locale }),
    ),
};

/** The breed with this slug, current or former, as a resolver returns it, or null. */
const find = async (
  slug: string,
  locale: LocaleCode,
  { prisma, reader }: GraphqlContext,
): Promise<BreedView | null> => {
  const breed = await findBreed(prisma, slug);
  if (!breed) return null;
  return breedView(breed, reader.breedRows([breed.slug]), reader.reference(locale));
};

const nodeLoader: NodeLoader = async (key, locale, context) => {
  const [slug] = key;
  if (key.length !== 1 || slug === undefined) return null;
  return find(slug, locale, context);
};

export const breedModule: SchemaModule = {
  typeDefs: breedTypeDefs,
  resolvers: {
    Breed: breedResolvers,
    BreedTranslation: translationResolvers,
    ImageView: enumResolver(IMAGE_VIEWS),
    Query: {
      breed: (
        _root: unknown,
        { slug, locale }: { slug: string; locale: LocaleCode },
        context: GraphqlContext,
      ) => find(slug, locale, context),
    },
  },
  nodeLoaders: { [TYPE_NAME]: nodeLoader },
};
