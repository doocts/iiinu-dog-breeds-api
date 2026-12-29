import { LOCALES, type LocaleCode } from "../../registry/locales";
import type { GraphqlContext } from "../context";
import { decodeId } from "../ids";
import { mergeResolvers, type NodeLoader, type NodeValue } from "../module";
import { SCHEMA_MODULES } from "../modules";
import { type ScalarResolvers, scalarResolvers } from "../scalars";

/** The keys in `_meta` that the release scripts write. */
const META_KEYS = { dataVersion: "dataVersion", releasedAt: "releasedAt" } as const;

const nodeLoaders = new Map<string, NodeLoader>(
  SCHEMA_MODULES.flatMap((module) => Object.entries(module.nodeLoaders)),
);

const foundationResolvers = {
  // The enum carries the code the tables store, so resolvers see "ja" for JA.
  Locale: Object.fromEntries(LOCALES.map((locale) => [locale.enumName, locale.code])),
  Node: {
    __resolveType: (value: NodeValue) => value.typeName,
  },
  Query: {
    node: async (
      _root: unknown,
      { id, locale }: { id: string; locale: LocaleCode },
      context: GraphqlContext,
    ): Promise<NodeValue | null> => {
      const decoded = decodeId(id);
      const load = decoded && nodeLoaders.get(decoded.typeName);
      if (!decoded || !load) return null;
      return load(decoded.key, locale, context);
    },
    locales: async (_root: unknown, _args: unknown, { reader }: GraphqlContext) =>
      (await reader.locales()).map(({ code, tag, endonym }) => ({ code, tag, endonym })),
    meta: async (_root: unknown, _args: unknown, { prisma }: GraphqlContext) => {
      const rows = await prisma.meta.findMany({
        where: { key: { in: Object.values(META_KEYS) } },
      });
      const valueOf = (key: string) => rows.find((row) => row.key === key)?.value ?? null;
      return {
        dataVersion: valueOf(META_KEYS.dataVersion),
        releasedAt: valueOf(META_KEYS.releasedAt),
      };
    },
  },
};

/** Every resolver, with the scalars of the runtime's own graphql-scalars. */
export const createResolvers = (scalars: ScalarResolvers) => ({
  ...mergeResolvers([foundationResolvers, ...SCHEMA_MODULES.map((module) => module.resolvers)]),
  // Not merged: a scalar is a GraphQLScalarType, which a spread would turn into a plain object.
  ...scalarResolvers(scalars),
});
