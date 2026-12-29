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

export const scalarTypeDefs = /* GraphQL */ `
  "A calendar day, as YYYY-MM-DD."
  scalar Date

  "A moment in time, as an ISO 8601 date and time in UTC."
  scalar DateTime

  "An absolute URL."
  scalar URL

  "A color as a hexadecimal code, such as #1f1c1b."
  scalar HexColorCode
`;

export const scalarResolvers = (scalars: ScalarResolvers) => ({
  Date: scalars.DateResolver,
  DateTime: scalars.DateTimeResolver,
  URL: scalars.URLResolver,
  HexColorCode: scalars.HexColorCodeResolver,
});
