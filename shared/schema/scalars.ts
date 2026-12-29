/**
 * The custom scalars, from graphql-scalars. Only its types are imported: each runtime passes
 * the resolvers from its own node_modules (see shared/http/graphqlApp.ts), so the Worker bundle
 * does not carry a second copy of graphql.
 */
import type {
  DateResolver,
  DateTimeResolver,
  HexColorCodeResolver,
  URLResolver,
} from "graphql-scalars";

export type ScalarResolvers = {
  DateResolver: typeof DateResolver;
  DateTimeResolver: typeof DateTimeResolver;
  HexColorCodeResolver: typeof HexColorCodeResolver;
  URLResolver: typeof URLResolver;
};

// No descriptions here: the schema takes each scalar's description from its graphql-scalars
// resolver, which would replace one written in the SDL.
export const scalarTypeDefs = /* GraphQL */ `
  scalar Date
  scalar DateTime
  scalar URL
  scalar HexColorCode
`;

export const scalarResolvers = (scalars: ScalarResolvers) => ({
  Date: scalars.DateResolver,
  DateTime: scalars.DateTimeResolver,
  URL: scalars.URLResolver,
  HexColorCode: scalars.HexColorCodeResolver,
});
