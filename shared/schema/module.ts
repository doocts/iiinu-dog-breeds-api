/**
 * The shape each part of the schema (attributes, diseases …) takes: its SDL, its resolvers and
 * how `node(id:)` finds each of its types that implement Node.
 */
import type { LocaleCode } from "../registry/locales";
import type { Snapshot } from "./snapshot";

/** A value a resolver returns for a type that implements Node; `typeName` picks the type. */
export type NodeValue = { readonly typeName: string };

/** Finds the value an id's key names, in a language, or null when there is none. */
export type NodeLoader = (
  key: readonly string[],
  locale: LocaleCode,
  snapshot: Snapshot,
) => NodeValue | null;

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

/** The arguments of every `breeds` connection: forward, backward or offset paging and the order. */
export const BREED_CONNECTION_ARGUMENTS = `
    "Return at most this many breeds from the start of the range (0 to 2,000). Defaults to 100 when neither first nor last is given; not together with last."
    first: Int
    "Skip this many breeds from the start of the range, in the order asked for, then return \`first\` breeds: for page numbers (\`offset: (page - 1) * first\`). 0 or more, and only together with first, not with last, after or before. An offset at or past the end returns no breeds, with totalCount and pageInfo as usual. To go on from an offset page, pass its endCursor as after. Prefer cursors to page through a list: when the data changes an offset counts again, while a cursor keeps its place."
    offset: Int
    "Return the breeds after the breed of this cursor."
    after: String
    "Return at most this many breeds from the end of the range (0 to 2,000); not together with first."
    last: Int
    "Return the breeds before the breed of this cursor."
    before: String
    "The order of the breeds. By default, by name in the language asked for, A to Z. A cursor works only with the order and language it was made with."
    orderBy: BreedOrder`;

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
