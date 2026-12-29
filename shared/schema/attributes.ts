/**
 * The attribute types (Size, Color, Country …), their root fields and resolvers, generated from
 * the attribute registry: one type per kind, with the columns and tree fields the kind has.
 */
import type { COUNTRY_KINDS } from "../data/schema";
import {
  ATTRIBUTE_KINDS,
  type AttributeKind,
  type AttributeKindName,
  BREED_FIELDS,
} from "../registry/attributes";
import { LOCALES, type LocaleCode } from "../registry/locales";
import { attributeKey, type BreedSlugsByValue } from "./breedLinks";
import { type BreedConnectionArgs, breedConnection } from "./breedList";
import type { GraphqlContext } from "./context";
import { enumNameOf, enumResolver } from "./enums";
import { encodeId } from "./ids";
import {
  BREED_CONNECTION_ARGUMENTS,
  LOCALE_ARGUMENT,
  type NodeLoader,
  type NodeValue,
  type SchemaModule,
} from "./module";
import type { AttributeEntry, AttributeKindIndex, Reference } from "./reference";
import { ancestorsOf, descendantsOf } from "./tree";

/** A registry entry, with its kind narrowed to the registered names. */
type RegisteredKind = AttributeKind & { kind: AttributeKindName };

const COUNTRY_KIND_VALUES = [
  "continent",
  "region",
  "country",
  "subdivision",
] as const satisfies typeof COUNTRY_KINDS;

const COUNTRY_KIND_DESCRIPTIONS: Record<(typeof COUNTRY_KIND_VALUES)[number], string> = {
  continent: "A continent, such as Asia.",
  region: "A region that spans or lies within countries, such as Siberia.",
  country: "A country, or a territory listed like one.",
  subdivision: "A part of a country, such as a prefecture or a state.",
};

/** Texts every attribute value and disease has, in the language a root field asked for. */
export type TranslatableEntry = Readonly<{
  slug: string;
  name: string;
  description: string | null;
  reading: string | null;
  indexHeading: string | null;
  isFallback: boolean;
}>;

/** What a resolver returns for a value: the entry, the type it is shown as and its language. */
export type EntryView<Entry> = NodeValue & Readonly<{ entry: Entry; reference: Reference }>;

/** The fields of the Attribute interface every attribute type and Disease repeats. */
export const commonFieldTypeDefs = ({
  breedsDescription,
  isTree,
}: {
  breedsDescription: string;
  isTree: boolean;
}) => {
  const descendants = isTree
    ? `("Include the breeds of every value below this one." includeDescendants: Boolean = true)`
    : "";
  const treeNote = isTree ? " By default, the breeds of every value below this one count too." : "";
  return `
    "An opaque global id, which \`node\` takes, made from the type and the slug: it stays the same across data releases unless the slug changes."
    id: ID!
    "The key of the value in the data and in URLs. It stays the same across data releases."
    slug: String!
    "The name in the language asked for, or the English one where the value has none (see \`isFallback\`)."
    name: String!
    "What the value means, or null when the data does not describe it."
    description: String
    "The place of the value in its data file, from 0. Lists of values come in this order."
    position: Int!
    "How many breeds ${breedsDescription}.${treeNote}"
    breedCount${descendants}: Int!
    "The ids of the breeds that ${breedsDescription}, in slug order.${treeNote}"
    breedIds${descendants}: [ID!]!
    "The breeds that ${breedsDescription}, a page at a time, in the language asked for.${treeNote}"
    breeds(${isTree ? `"Include the breeds of every value below this one." includeDescendants: Boolean = true` : ""}${BREED_CONNECTION_ARGUMENTS}): BreedConnection!
    "The languages the value has its own texts in. In any other language it returns the English texts."
    translatedLocales: [Locale!]!
    "True when the texts returned are the English ones, because the value has none in the language asked for."
    isFallback: Boolean!
    "The texts of the value in each language named, in that order, or in every language when none is named."
    translations("The languages to return, in the order to return them." locales: [Locale!]): [AttributeTranslation!]!
  `;
};

export const readingFieldTypeDefs = `
    "What the name is read as in the language asked for, such as its kana in Japanese. Null in languages without readings."
    reading: String
    "The heading an alphabetical index lists the value under in the language asked for, such as カ or K."
    indexHeading: String!
`;

const attributeInterfaceTypeDefs = /* GraphQL */ `
  """
  A value of an attribute kind, such as one size or one color. A kind can have an \`unknown\`
  value: a breed with it was looked into and the value is not known. A breed with no value
  at all has not been recorded yet.
  """
  interface Attribute implements Node {
    ${commonFieldTypeDefs({ breedsDescription: "have this value", isTree: false })}
  }

  "The texts of an attribute value or a disease in one language."
  type AttributeTranslation {
    "The language of these texts."
    locale: Locale!
    "True when the value has no texts in this language and these are the English ones."
    isFallback: Boolean!
    "The name in this language."
    name: String!
    "What the value means, in this language, or null when the data does not describe it."
    description: String
    "What the name is read as in this language. Null in languages without readings and in kinds that are not indexed."
    reading: String
    "The heading an alphabetical index lists the value under in this language. Null in kinds that are not indexed, which keep the order of their data file."
    indexHeading: String
  }

  "What kind of place a country value is."
  enum CountryKind {
    ${COUNTRY_KIND_VALUES.map((value) => `"${COUNTRY_KIND_DESCRIPTIONS[value]}" ${enumNameOf(value)}`).join("\n    ")}
  }
`;

const camelCase = (kind: string) =>
  kind.replace(/-(.)/g, (_match, letter: string) => letter.toUpperCase());

/** The root field that lists a kind's values (`eyeColors`) and the one that finds one (`eyeColor`). */
export const listFieldOf = (kind: AttributeKind) => camelCase(kind.kind);
export const singleFieldOf = (kind: AttributeKind) =>
  kind.typeName.charAt(0).toLowerCase() + kind.typeName.slice(1);

/** The field whose values a kind's values list their breeds by (see BreedField.listsBreeds). */
const listingFieldOf = (kind: AttributeKind) => {
  const field = BREED_FIELDS.find(
    (candidate) => candidate.kind === kind.kind && candidate.listsBreeds,
  );
  if (!field) throw new Error(`No breed field lists the breeds of ${kind.kind}`);
  return field.field;
};

const kindTypeDefs = (kind: AttributeKind) => {
  const { typeName, isTree, hasReading, columns } = kind;
  const fields = [
    commonFieldTypeDefs({
      breedsDescription: `have this value in \`${listingFieldOf(kind)}\``,
      isTree,
    }),
  ];
  if (hasReading) fields.push(readingFieldTypeDefs);
  if (columns.includes("hexCodes"))
    fields.push(`
    "The colors the value stands for, as hex codes. Empty when it stands for no single color, as \`unknown\` does."
    hexCodes: [HexColorCode!]!`);
  if (columns.includes("isoCode"))
    fields.push(`
    "The ISO 3166 code: a country code such as JP. It can hold a subdivision code such as JP-13, though the data has no subdivisions yet. Null for continents, regions and \`unknown\`."
    isoCode: String`);
  if (columns.includes("countryKind"))
    fields.push(`
    "Whether the place is a continent, a region, a country or a subdivision. Null for \`unknown\`, which is no place."
    kind: CountryKind`);
  if (isTree)
    fields.push(`
    "The value one level up, or null at the top of the tree."
    parent: ${typeName}
    "The values one level down, in the order of the data file."
    children: [${typeName}!]!
    "Every value above this one, from the top of the tree down to its parent."
    ancestors: [${typeName}!]!`);
  return /* GraphQL */ `
  "${kind.description}"
  type ${typeName} implements Node & Attribute {
    ${fields.join("\n")}
  }
`;
};

/** The order a root list of values can be asked in. */
const attributeOrderTypeDefs = /* GraphQL */ `
  "What a list of values is ordered by."
  enum AttributeOrderField {
    "The order of the data file (\`position\`)."
    POSITION
    "The name, in the alphabetical order of the language asked for, as the breed list orders breeds (in Japanese, the order of the reading)."
    NAME
  }

  "The order of a list of values."
  input AttributeOrder {
    "What to order the values by."
    field: AttributeOrderField!
    "From first to last (ASC, the default) or the reverse."
    direction: OrderDirection! = ASC
  }
`;

export const ATTRIBUTE_ORDER_ARGUMENT = `"The order of the values. By default, the order of the data file." orderBy: AttributeOrder`;

type AttributeOrder = { field: "POSITION" | "NAME"; direction: "ASC" | "DESC" };

/** `values` (in position order) in the order asked for; NAME is the language's `sortOrder`. */
export const inOrder = <Entry extends { sortOrder: number }>(
  values: readonly Entry[],
  orderBy: AttributeOrder | null | undefined,
): readonly Entry[] => {
  if (!orderBy) return values;
  const ordered =
    orderBy.field === "NAME" ? [...values].sort((a, b) => a.sortOrder - b.sortOrder) : [...values];
  return orderBy.direction === "DESC" ? ordered.reverse() : ordered;
};

const queryTypeDefs = `
  extend type Query {
    ${ATTRIBUTE_KINDS.map(
      (kind) => `
    "Every ${kind.typeName} value, in the order of the data file${kind.hasReading ? " unless asked for another" : ""}."
    ${listFieldOf(kind)}(${LOCALE_ARGUMENT}${kind.hasReading ? `, ${ATTRIBUTE_ORDER_ARGUMENT}` : ""}): [${kind.typeName}!]!
    "The ${kind.typeName} value with this slug, or null when there is none."
    ${singleFieldOf(kind)}("The slug of the value." slug: String!, ${LOCALE_ARGUMENT}): ${kind.typeName}`,
    ).join("\n")}
  }
`;

/** The breeds of a value, with those of every value below it when asked. */
export const breedSlugsOf = (
  key: string,
  breeds: BreedSlugsByValue,
  below: readonly string[] = [],
): readonly string[] => {
  if (below.length === 0) return breeds.get(key) ?? [];
  const all = new Set(breeds.get(key));
  for (const other of below) for (const slug of breeds.get(other) ?? []) all.add(slug);
  return [...all].sort();
};

/** The resolvers of the fields every attribute value and disease shares. */
export const commonResolvers = <Entry extends TranslatableEntry>({
  entryIn,
  breedSlugs,
}: {
  /** The same value in another language. */
  entryIn: (
    view: EntryView<Entry>,
    locale: LocaleCode,
    context: GraphqlContext,
  ) => Promise<Entry | undefined>;
  breedSlugs: (
    view: EntryView<Entry>,
    includeDescendants: boolean,
    context: GraphqlContext,
  ) => Promise<readonly string[]>;
}) => {
  const breedIds = async (
    view: EntryView<Entry>,
    { includeDescendants = true }: { includeDescendants?: boolean },
    context: GraphqlContext,
  ) => (await breedSlugs(view, includeDescendants, context)).map((slug) => encodeId("Breed", slug));
  return {
    id: (view: EntryView<Entry>) => encodeId(view.typeName, view.entry.slug),
    slug: (view: EntryView<Entry>) => view.entry.slug,
    name: (view: EntryView<Entry>) => view.entry.name,
    description: (view: EntryView<Entry>) => view.entry.description,
    reading: (view: EntryView<Entry>) => view.entry.reading,
    indexHeading: (view: EntryView<Entry>) => view.entry.indexHeading,
    isFallback: (view: EntryView<Entry>) => view.entry.isFallback,
    breedIds,
    breedCount: async (
      view: EntryView<Entry>,
      args: { includeDescendants?: boolean },
      context: GraphqlContext,
    ) => (await breedIds(view, args, context)).length,
    breeds: async (
      view: EntryView<Entry>,
      {
        includeDescendants = true,
        ...args
      }: BreedConnectionArgs & { includeDescendants?: boolean },
      context: GraphqlContext,
    ) =>
      breedConnection(
        context,
        view.reference,
        { slugs: await breedSlugs(view, includeDescendants, context) },
        args,
      ),
    translatedLocales: async (view: EntryView<Entry>, _args: unknown, context: GraphqlContext) => {
      const entries = await Promise.all(
        LOCALES.map(({ code }) =>
          code === view.reference.locale ? view.entry : entryIn(view, code, context),
        ),
      );
      return LOCALES.filter((_locale, index) => entries[index]?.isFallback === false).map(
        (locale) => locale.code,
      );
    },
    translations: async (
      view: EntryView<Entry>,
      { locales }: { locales?: readonly LocaleCode[] | null },
      context: GraphqlContext,
    ) => {
      const wanted = [...new Set(locales ?? LOCALES.map((locale) => locale.code))];
      const entries = await Promise.all(wanted.map((code) => entryIn(view, code, context)));
      return wanted.flatMap((locale, index) => {
        const entry = entries[index];
        if (!entry) return [];
        const { name, description, reading, indexHeading, isFallback } = entry;
        return [{ locale, isFallback, name, description, reading, indexHeading }];
      });
    },
  };
};

type AttributeView = EntryView<AttributeEntry>;

/** The values of one kind in the reference's language. */
export const kindIndex = async (
  reference: Reference,
  kind: AttributeKindName,
): Promise<AttributeKindIndex> => {
  const index = (await reference.attributes()).get(kind);
  if (!index) throw new Error(`No values of ${kind} were read`);
  return index;
};

/** What a resolver returns for an attribute value of a kind. */
export const attributeView = (
  kind: AttributeKind,
  entry: AttributeEntry,
  reference: Reference,
): AttributeView => ({ typeName: kind.typeName, entry, reference });

const kindResolvers = (kind: RegisteredKind) => {
  const view = (entry: AttributeEntry, reference: Reference) =>
    attributeView(kind, entry, reference);
  const resolvers: Record<string, unknown> = {
    ...commonResolvers<AttributeEntry>({
      entryIn: async ({ entry }, locale, { reader }) =>
        (await kindIndex(reader.reference(locale), kind.kind)).bySlug.get(entry.slug),
      breedSlugs: async ({ entry, reference }, includeDescendants, { reader }) => {
        const breeds = await reader.attributeBreeds();
        const below =
          kind.isTree && includeDescendants
            ? descendantsOf((await kindIndex(reference, kind.kind)).childrenOf, entry.slug).map(
                (child) => attributeKey(child.kind, child.slug),
              )
            : [];
        return breedSlugsOf(attributeKey(kind.kind, entry.slug), breeds, below);
      },
    }),
    position: ({ entry }: AttributeView) => entry.position,
  };
  if (!kind.hasReading) {
    delete resolvers.reading;
    delete resolvers.indexHeading;
  }
  if (kind.columns.includes("hexCodes"))
    resolvers.hexCodes = ({ entry }: AttributeView) => entry.hexCodes;
  if (kind.columns.includes("isoCode"))
    resolvers.isoCode = ({ entry }: AttributeView) => entry.isoCode;
  if (kind.columns.includes("countryKind"))
    resolvers.kind = ({ entry }: AttributeView) => entry.countryKind;
  if (kind.isTree) {
    resolvers.parent = async ({ entry, reference }: AttributeView) => {
      if (entry.parentSlug === null) return null;
      const parent = (await kindIndex(reference, kind.kind)).bySlug.get(entry.parentSlug);
      return parent ? view(parent, reference) : null;
    };
    resolvers.children = async ({ entry, reference }: AttributeView) =>
      ((await kindIndex(reference, kind.kind)).childrenOf.get(entry.slug) ?? []).map((child) =>
        view(child, reference),
      );
    resolvers.ancestors = async ({ entry, reference }: AttributeView) =>
      ancestorsOf((await kindIndex(reference, kind.kind)).bySlug, entry).map((parent) =>
        view(parent, reference),
      );
  }

  type RootArgs = { locale: LocaleCode; slug?: string; orderBy?: AttributeOrder | null };
  const query = {
    [listFieldOf(kind)]: async (
      _root: unknown,
      { locale, orderBy }: RootArgs,
      { reader }: GraphqlContext,
    ) => {
      const reference = reader.reference(locale);
      return inOrder((await kindIndex(reference, kind.kind)).values, orderBy).map((entry) =>
        view(entry, reference),
      );
    },
    [singleFieldOf(kind)]: async (
      _root: unknown,
      { locale, slug }: RootArgs,
      { reader }: GraphqlContext,
    ) => {
      const reference = reader.reference(locale);
      const entry = (await kindIndex(reference, kind.kind)).bySlug.get(slug ?? "");
      return entry ? view(entry, reference) : null;
    },
  };

  const nodeLoader: NodeLoader = async (key, locale, { reader }) => {
    const [slug] = key;
    if (key.length !== 1 || slug === undefined) return null;
    const reference = reader.reference(locale);
    const entry = (await kindIndex(reference, kind.kind)).bySlug.get(slug);
    return entry ? view(entry, reference) : null;
  };

  return { resolvers, query, nodeLoader };
};

const kinds = ATTRIBUTE_KINDS.map((kind) => ({ kind, ...kindResolvers(kind) }));

export const attributesModule: SchemaModule = {
  typeDefs: [
    attributeInterfaceTypeDefs,
    attributeOrderTypeDefs,
    ...ATTRIBUTE_KINDS.map(kindTypeDefs),
    queryTypeDefs,
  ].join("\n"),
  resolvers: {
    Attribute: { __resolveType: (value: NodeValue) => value.typeName },
    CountryKind: enumResolver(COUNTRY_KIND_VALUES),
    Query: Object.assign({}, ...kinds.map(({ query }) => query)),
    ...Object.fromEntries(kinds.map(({ kind, resolvers }) => [kind.typeName, resolvers])),
  },
  nodeLoaders: Object.fromEntries(kinds.map(({ kind, nodeLoader }) => [kind.typeName, nodeLoader])),
};
