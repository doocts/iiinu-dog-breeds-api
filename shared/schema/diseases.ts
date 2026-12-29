/**
 * Diseases: attribute-like values with a table of their own, because each language cites its
 * own sources.
 */
import type { LocaleCode } from "../registry/locales";
import {
  ATTRIBUTE_ORDER_ARGUMENT,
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

const find = (reference: Reference, slug: string): DiseaseView | null => {
  const entry = reference.diseases.bySlug.get(slug);
  return entry ? diseaseView(entry, reference) : null;
};

const nodeLoader: NodeLoader = (key, locale, snapshot) => {
  const [slug] = key;
  if (key.length !== 1 || slug === undefined) return null;
  return find(snapshot.reference(locale), slug);
};

type RootArgs = { locale: LocaleCode; slug?: string };

export const diseasesModule: SchemaModule = {
  typeDefs: diseaseTypeDefs,
  resolvers: {
    Disease: {
      ...commonResolvers<DiseaseEntry>({
        entryIn: ({ entry, reference }, locale) =>
          reference.snapshot.reference(locale).diseases.bySlug.get(entry.slug),
        scopeOf: ({ entry }) => ({ type: "disease", slug: entry.slug }),
      }),
      position: ({ entry }: DiseaseView) => entry.position,
      sources: ({ entry }: DiseaseView) => (entry.source ? [entry.source] : []),
    },
    Query: {
      diseases: async (
        _root: unknown,
        { locale, orderBy }: RootArgs & { orderBy?: Parameters<typeof inOrder>[1] },
        context: GraphqlContext,
      ) => {
        const reference = (await context.snapshot()).reference(locale);
        return inOrder(reference.diseases.values, orderBy).map((entry) =>
          diseaseView(entry, reference),
        );
      },
      disease: async (_root: unknown, { locale, slug }: RootArgs, context: GraphqlContext) =>
        find((await context.snapshot()).reference(locale), slug ?? ""),
    },
  },
  nodeLoaders: { [TYPE_NAME]: nodeLoader },
};
