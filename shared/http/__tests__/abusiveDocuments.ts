/**
 * Documents found in review that ask for far more than any page needs: each must be rejected,
 * by the limits on a document before it runs or by the response budget while it runs.
 */
import { WHOLE_BREED } from "./clientDocuments";

const TEXTS = "description history features traits health notes origin";
const TEXTS_IN_TWO_LANGUAGES = `translations(locales: [EN, JA]) { name reading ${TEXTS} }`;
const EVERY_COLOR_WITH_TEXTS = `colors { breeds(first: 2000) { nodes { ${TEXTS} ${TEXTS_IN_TWO_LANGUAGES} } } }`;

const aliased = (count: number, field: string) =>
  `{ ${Array.from({ length: count }, (_, index) => `a${index}: ${field}`).join(" ")} }`;

const textsOfBreedsOf = (list: string) => `${list} { breeds(first: 2000) { nodes { ${TEXTS} } } }`;

/** Two response names as long as the limit allows. */
const LONG_NAMES = ["a", "b"].map((letter) => letter.repeat(64));

export const ABUSIVE_DOCUMENTS: Readonly<Record<string, string>> = {
  "the breed ids of each value of every breed": `{
    breeds(first: 2000) {
      nodes {
        colors { breedIds } patterns { breedIds } roles { breedIds } country { breedIds }
        size { breedIds } eyeColors { breedIds } earTypes { breedIds } tailTypes { breedIds }
        diseases { breedIds }
      }
    }
  }`,
  "every field of every breed": `{ breeds(first: 2000, locale: JA) { nodes { ${WHOLE_BREED.slice(
    WHOLE_BREED.indexOf("{", WHOLE_BREED.indexOf("breed(")) + 1,
    WHOLE_BREED.lastIndexOf("}", WHOLE_BREED.lastIndexOf("}") - 1),
  )} } } }`,
  "the texts of every breed of every color, in two languages": `{ ${EVERY_COLOR_WITH_TEXTS} }`,
  "the same, aliased 3 times": aliased(3, EVERY_COLOR_WITH_TEXTS),
  "the same, aliased 7 times": aliased(7, EVERY_COLOR_WITH_TEXTS),
  "the texts of every breed of every value of seven lists": `{
    ${["colors", "patterns", "eyeColors", "tailTypes", "earTypes", "diseases", "countries"].map(textsOfBreedsOf).join("\n    ")}
  }`,
  "the texts of every breed of every country, in two languages": `{ countries { breeds(first: 2000) { nodes { ${TEXTS_IN_TWO_LANGUAGES} } } } }`,
  "19 aliases of every breed's description for every color": aliased(
    19,
    "colors(orderBy: { field: NAME }) { breeds(first: 2000) { nodes { description } } }",
  ),
  "the breed ids of every country, its children and its ancestors": `{
    countries {
      breedIds
      children { breedIds children { breedIds children { breedIds } } }
      ancestors { breedIds children { breedIds } }
    }
  }`,
  "the type name of the breeds of each color of every breed, under two long aliases": `{
    breeds(first: 2000) {
      nodes { colors { breeds(first: 22) { nodes { ${LONG_NAMES.map((name) => `${name}: __typename`).join(" ")} } } } }
    }
  }`,
  "20 aliases of the breed count of each color of every breed": aliased(
    20,
    "breeds(first: 2000) { nodes { colors { breeds(first: 0) { totalCount } } } }",
  ),
  "20 aliases of the schema's types, fields and arguments": aliased(
    20,
    "__schema { types { name fields { name args { name type { name } } type { name } } } }",
  ),
};
