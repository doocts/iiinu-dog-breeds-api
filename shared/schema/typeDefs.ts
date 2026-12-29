import { LOCALES } from "../registry/locales";

// The Locale enum comes from the locale registry; everything else is written out below.

export const typeDefs = /* GraphQL */ `
  "A language the data is written in."
  enum Locale {
    ${LOCALES.map((locale) => locale.enumName).join("\n    ")}
  }

  type LocaleInfo {
    code: Locale!
    "The BCP 47 language tag, such as \\"en\\" or \\"zh-Hans\\"."
    tag: String!
  }

  "About the data release the API serves."
  type Meta {
    "Changes with every release of the data, so a client can tell when cached answers are stale."
    dataVersion: String!
  }

  type Query {
    "Every language the data is written in, in a stable order."
    locales: [LocaleInfo!]!
    meta: Meta!
  }
`;
