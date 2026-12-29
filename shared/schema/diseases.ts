/**
 * Diseases: attribute-like values with a table of their own, because each language cites its
 * own sources.
 */
import type { LocaleCode } from "../registry/locales";
import {
  ATTRIBUTE_ORDER_ARGUMENT,
  breedSlugsOf,
  commonFieldTypeDefs,
  commonResolvers,
  type EntryView,
  inOrder,
  readingFieldTypeDefs,
} from "./attributes";
import type { GraphqlContext } from "./context";
import { LOCALE_ARGUMENT, type NodeLoader, type SchemaModule } from "./module";
import type { DiseaseEntry, Reference } from "./reference";

const diseaseTypeDefs = /* GraphQL */ `
  "A health condition a breed is prone to."
  type Disease implements Node & Attribute {
    ${commonFieldTypeDefs({ breedsDescription: "are prone to this disease", isTree: false })}
    ${readingFieldTypeDefs}
    "Where the description comes from, in the language asked for. Only that language's own sources: empty when it cites none, and never the English ones in their place."
    sources: [Source!]!
  }

  "A published work a text is based on."
  type Source {
    "Where the work can be read."
    url: URL!
    "The title of the work."
    title: String!
    "Who published the work."
    publisher: String!
  }

  extend type Query {
    "Every disease, in the order of the data file unless asked for another."
    diseases(${LOCALE_ARGUMENT}, ${ATTRIBUTE_ORDER_ARGUMENT}): [Disease!]!
    "The disease with this slug, or null when there is none."
    disease("The slug of the disease." slug: String!, ${LOCALE_ARGUMENT}): Disease
  }
`;

const TYPE_NAME = "Disease";

type DiseaseView = EntryView<DiseaseEntry>;

/** What a resolver returns for a disease. */
export const diseaseView = (entry: DiseaseEntry, reference: Reference): DiseaseView => ({
  typeName: TYPE_NAME,
  entry,
  reference,
});

const find = async (reference: Reference, slug: string): Promise<DiseaseView | null> => {
  const entry = (await reference.diseases()).bySlug.get(slug);
  return entry ? diseaseView(entry, reference) : null;
};

const nodeLoader: NodeLoader = async (key, locale, { reader }) => {
  const [slug] = key;
  if (key.length !== 1 || slug === undefined) return null;
  return find(reader.reference(locale), slug);
};

type RootArgs = { locale: LocaleCode; slug?: string };

export const diseasesModule: SchemaModule = {
  typeDefs: diseaseTypeDefs,
  resolvers: {
    Disease: {
      ...commonResolvers<DiseaseEntry>({
        entryIn: async ({ entry }, locale, { reader }) =>
          (await reader.reference(locale).diseases()).bySlug.get(entry.slug),
        breedSlugs: async ({ entry }, _includeDescendants, { reader }) =>
          breedSlugsOf(entry.slug, await reader.diseaseBreeds()),
      }),
      position: ({ entry }: DiseaseView) => entry.position,
      sources: ({ entry }: DiseaseView) => (entry.source ? [entry.source] : []),
    },
    Query: {
      diseases: async (
        _root: unknown,
        { locale, orderBy }: RootArgs & { orderBy?: Parameters<typeof inOrder>[1] },
        { reader }: GraphqlContext,
      ) => {
        const reference = reader.reference(locale);
        return inOrder((await reference.diseases()).values, orderBy).map((entry) =>
          diseaseView(entry, reference),
        );
      },
      disease: (_root: unknown, { locale, slug }: RootArgs, { reader }: GraphqlContext) =>
        find(reader.reference(locale), slug ?? ""),
    },
  },
  nodeLoaders: { [TYPE_NAME]: nodeLoader },
};
