/**
 * The shape each part of the schema (attributes, diseases …) takes: its SDL, its resolvers and
 * how `node(id:)` finds each of its types that implement Node.
 */
import type { LocaleCode } from "../registry/locales";
import type { GraphqlContext } from "./context";

/** A value a resolver returns for a type that implements Node; `typeName` picks the type. */
export type NodeValue = { readonly typeName: string };

/** Finds the row an id's key names, in a language, or null when there is none. */
export type NodeLoader = (
  key: readonly string[],
  locale: LocaleCode,
  context: GraphqlContext,
) => Promise<NodeValue | null>;

/** Resolvers by type and field. The schema checks them against the SDL when it is built. */
export type Resolvers = Record<string, Record<string, unknown>>;

export type SchemaModule = Readonly<{
  typeDefs: string;
  resolvers: Resolvers;
  /** A loader for each Node type of the module, by type name. */
  nodeLoaders: Readonly<Record<string, NodeLoader>>;
}>;

/** The `locale` argument every root field that returns language-dependent data takes. */
export const LOCALE_ARGUMENT = `"The language to answer in. Every field below this one answers in it." locale: Locale = EN`;

/** Merges resolver maps, type by type. */
export const mergeResolvers = (maps: readonly Resolvers[]): Resolvers => {
  const merged: Resolvers = {};
  for (const map of maps) {
    for (const [typeName, fields] of Object.entries(map)) {
      merged[typeName] = { ...merged[typeName], ...fields };
    }
  }
  return merged;
};
