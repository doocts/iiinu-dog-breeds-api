import { LOCALES } from "../registry/locales";
import { LOCALE_ARGUMENT } from "./module";
import { SCHEMA_MODULES } from "./modules";
import { scalarTypeDefs } from "./scalars";

const foundationTypeDefs = /* GraphQL */ `
  "A language the data is written in."
  enum Locale {
    ${LOCALES.map((locale) => `"The language with the BCP 47 tag \\"${locale.tag}\\"." ${locale.enumName}`).join("\n    ")}
  }

  "A language the data is written in, as \`locales\` lists it."
  type LocaleInfo {
    "The value to pass as a \`locale\` argument."
    code: Locale!
    "The BCP 47 language tag, such as \\"en\\" or \\"zh-Hans\\"."
    tag: String!
    "The language's name in itself, such as \\"日本語\\", to show in a language switcher."
    endonym: String!
  }

  "About the data release the API serves."
  type Meta {
    "A hash of the data the API answers from. It changes whenever any value does, so a client can tell when cached answers are stale."
    dataVersion: String!
    "When the data the API answers from was built from its source files: on the public API, by the release that deployed it."
    releasedAt: DateTime!
  }

  "An object with a global id, which \`node\` finds again."
  interface Node {
    "An opaque id, unique across every type. It stays the same across data releases unless the slug it is made from changes."
    id: ID!
  }

  "The entry points of the API. Each field that answers in a language takes its own \`locale\`."
  type Query {
    "The object with this id, or null when the id is not one this API made or names nothing."
    node(
      "An id from the \`id\` field of any type."
      id: ID!
      ${LOCALE_ARGUMENT}
    ): Node
    "Every language the data is written in, in a stable order."
    locales: [LocaleInfo!]!
    "About the data release the API serves."
    meta: Meta!
  }
`;

/** The whole SDL: the scalars, the foundation and every part of the schema. */
export const createTypeDefs = (): string =>
  [scalarTypeDefs, foundationTypeDefs, ...SCHEMA_MODULES.map((module) => module.typeDefs)].join(
    "\n",
  );
