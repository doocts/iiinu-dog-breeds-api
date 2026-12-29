import { LOCALES, type LocaleCode } from "../../registry/locales";
import type { GraphqlContext } from "../context";
import { decodeId } from "../ids";
import { mergeResolvers, type NodeLoader, type NodeValue } from "../module";
import { SCHEMA_MODULES } from "../modules";
import { type ScalarResolvers, scalarResolvers } from "../scalars";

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
      return load(decoded.key, locale, await context.snapshot());
    },
    locales: async (_root: unknown, _args: unknown, context: GraphqlContext) =>
      (await context.snapshot()).locales.map(({ code, tag, endonym }) => ({ code, tag, endonym })),
    // The release recorded with the data the snapshot holds, so that it names what is served.
    meta: async (_root: unknown, _args: unknown, context: GraphqlContext) =>
      (await context.snapshot()).meta,
  },
};

/** Every resolver, with the scalars of the runtime's own graphql-scalars. */
export const createResolvers = (scalars: ScalarResolvers) => ({
  ...mergeResolvers([foundationResolvers, ...SCHEMA_MODULES.map((module) => module.resolvers)]),
  // Not merged: a scalar is a GraphQLScalarType, which a spread would turn into a plain object.
  ...scalarResolvers(scalars),
});
