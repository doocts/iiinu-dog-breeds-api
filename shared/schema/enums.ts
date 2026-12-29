/**
 * GraphQL enums for values the tables store in lower-case kebab-case: `foundation-stock` is
 * FOUNDATION_STOCK. The resolver map makes the enum carry the stored value, so resolvers read
 * and return the value as the table holds it.
 */

export const enumNameOf = (value: string): string => value.replace(/-/g, "_").toUpperCase();

/** The resolver of an enum: each GraphQL name mapped to the stored value. */
export const enumResolver = (values: readonly string[]): Record<string, string> =>
  Object.fromEntries(values.map((value) => [enumNameOf(value), value]));
