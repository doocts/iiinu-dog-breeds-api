/**
 * The largest documents a client realistically sends, built from the registry so that a new
 * attribute kind, breed field or language makes them larger too. The operation limits must
 * admit each of them with room to spare.
 */
import {
  ATTRIBUTE_KINDS,
  type AttributeKind,
  type AttributeKindName,
  attributeKindByName,
  BREED_FIELDS,
} from "../../registry/attributes";
import { LOCALES } from "../../registry/locales";

const EVERY_LOCALE = `[${LOCALES.map((locale) => locale.enumName).join(", ")}]`;

const camelCase = (kind: string) =>
  kind.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase());

/** Every field of an attribute value apart from its breeds and translations. */
const attributeFields = (kind: AttributeKind) =>
  [
    "id slug name description position isFallback translatedLocales",
    kind.hasReading ? "reading indexHeading" : "",
    kind.columns.includes("hexCodes") ? "hexCodes" : "",
    kind.columns.includes("isoCode") ? "isoCode" : "",
    kind.columns.includes("countryKind") ? "kind" : "",
    kind.isTree ? "parent { id slug name } ancestors { id slug name }" : "",
  ].join(" ");

const kindOfField = (kind: AttributeKindName) => attributeKindByName(kind);

/** (a) One breed with every field, the values it points at with theirs, in every language. */
export const WHOLE_BREED = `query WholeBreed($slug: String!) {
  breed(slug: $slug, locale: JA) {
    id slug name reading indexHeading
    alternativeNames(locales: ${EVERY_LOCALE}) { name locale }
    description history features traits health notes origin
    ${BREED_FIELDS.map(({ field, kind }) => `${field} { ${attributeFields(kindOfField(kind))} }`).join("\n    ")}
    diseases { id slug name description reading indexHeading sources { url title publisher } }
    recognitions {
      kennelClub { id slug abbreviation name websiteUrl country { slug name } }
      group { id slug name description position parent { id slug name } }
      status standardNumber
    }
    images { view url width height contentType alt }
    image(view: SIDE) { view url width height contentType alt }
    heightCm { min max } weightKg { min max } lifeExpectancyYears
    isHumanReviewed updatedAt translatedLocales isFallback
    translations(locales: ${EVERY_LOCALE}) {
      locale isFallback name reading indexHeading
      description history features traits health notes origin
      isHumanReviewed updatedAt
    }
  }
}`;

/** (b) Every breed on one page with what a list of breeds shows and filters by. */
export const FULL_BREED_LIST = `query FullBreedList {
  breeds(first: 2000, locale: JA) {
    totalCount
    pageInfo { hasNextPage endCursor }
    nodes {
      id slug name reading indexHeading isFallback isHumanReviewed updatedAt
      size { slug name } country { slug name } breedType { slug }
      image { url width height alt }
    }
  }
}`;

const groupFields = "id slug name position breedIds breedCount";

/** (c) Every attribute list, the diseases and the kennel clubs with their groups and breed ids. */
export const EVERY_LIST = `query EveryList {
  ${ATTRIBUTE_KINDS.map(
    (kind) => `${camelCase(kind.kind)}(locale: JA) {
    ${attributeFields(kind)}
    breedIds breedCount
  }`,
  ).join("\n  ")}
  diseases(locale: JA) {
    id slug name reading indexHeading breedIds breedCount sources { url title publisher }
  }
  kennelClubs(locale: JA) {
    id slug abbreviation name country { slug }
    breeds(first: 0) { totalCount }
    groups {
      ${groupFields}
      children { ${groupFields} children { ${groupFields} } }
    }
  }
}`;

const pageOfBreeds = "breeds(first: 2000) { totalCount nodes { slug name reading image { url } } }";

/** (d) A kennel club's page: each group and section with every breed in it. */
export const CLUB_PAGE = `query ClubPage {
  kennelClub(slug: "fci", locale: JA) {
    slug abbreviation name websiteUrl
    groups {
      slug name description breedCount ${pageOfBreeds}
      children { slug name description breedCount ${pageOfBreeds} }
    }
  }
}`;

/**
 * (e) Every breed with the slug of each of its values and its other names in every language:
 * a whole catalogue to search and filter on the client.
 */
export const EVERY_BREED_FACETS = `query EveryBreedFacets {
  breeds(first: 2000, locale: JA) {
    totalCount
    nodes {
      slug name reading indexHeading image { url width height }
      alternativeNames(locales: ${EVERY_LOCALE}) { name locale }
      ${BREED_FIELDS.map(({ field }) => `${field} { slug }`).join(" ")}
      diseases { slug }
      heightCm { min max } weightKg { min max } lifeExpectancyYears
      recognitions { kennelClub { slug } group { slug } status }
    }
  }
}`;

/** Every breed with the breed ids of each of its values: megabytes of repeated ids. */
export const BREED_IDS_OF_EVERY_VALUE = `{
  breeds(first: 2000, locale: JA) {
    nodes {
      ${BREED_FIELDS.map(({ field }) => `${field} { breedIds }`).join(" ")}
      diseases { breedIds }
    }
  }
}`;

/** WHOLE_BREED's selection of one breed, to ask it of a page of breeds. */
const wholeBreedSelection = WHOLE_BREED.slice(
  WHOLE_BREED.indexOf("{", WHOLE_BREED.indexOf("breed(")) + 1,
  WHOLE_BREED.lastIndexOf("}", WHOLE_BREED.lastIndexOf("}") - 1),
);

/** (f) A page of 100 breeds with every field of each, as a client that pages a full export. */
export const EVERY_FIELD_OF_100_BREEDS = `query EveryFieldOf100Breeds {
  breeds(first: 100, locale: JA) {
    totalCount
    pageInfo { hasNextPage endCursor }
    nodes { ${wholeBreedSelection} }
  }
}`;

/** (g) A sitemap: every breed with when it changed in each language. */
export const SITEMAP = `query Sitemap {
  breeds(first: 2000) {
    totalCount
    nodes {
      id slug updatedAt translatedLocales
      translations(locales: ${EVERY_LOCALE}) { locale updatedAt isFallback }
    }
  }
}`;
