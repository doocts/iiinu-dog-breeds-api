import { afterAll, describe, expect, it } from "vitest";
import type { SeedData } from "../../data/load";
import { encodeId } from "../ids";
import { createTestDatabase } from "./testDatabase";

const GROUP_5 = "group-5-spitz-and-primitive-types";
const SECTION_5 = "section-5-asian-spitz-and-related-breeds";

/**
 * A third club with a group of the same slug as one of FCI's and no Japanese texts, and akita
 * filed in it; a description on FCI's group.
 */
const addClub = (data: SeedData) => {
  data.kennelClubs.push({
    slug: "jkc",
    abbreviation: "JKC",
    country: "japan",
    translations: { en: { name: "Japan Kennel Club" } },
    groups: [{ slug: GROUP_5, translations: { en: { name: "Group 5: Spitz and Primitive" } } }],
  });
  const fciGroup = data.kennelClubs
    .find((club) => club.slug === "fci")
    ?.groups.find((group) => group.slug === GROUP_5);
  const english = fciGroup?.translations.en;
  if (english) english.description = "Spitz and primitive types.";
  data.breeds
    .find((breed) => breed.slug === "akita")
    ?.recognitions.push({ kennelClub: "jkc", group: GROUP_5, status: "recognized" });
};

const database = createTestDatabase({ change: addClub });
const { executeQuery } = database;

afterAll(() => database.close());

const breedIds = (...slugs: string[]) => slugs.map((slug) => encodeId("Breed", slug));

describe("kennel clubs", () => {
  it("lists the clubs in the order of their data file, each with its top-level groups only", async () => {
    expect(
      await executeQuery(`{
        kennelClubs {
          slug abbreviation
          groups { slug position children { slug position parent { slug } } }
        }
      }`),
    ).toEqual({
      kennelClubs: [
        {
          slug: "fci",
          abbreviation: "FCI",
          groups: [
            {
              slug: GROUP_5,
              position: 0,
              children: [{ slug: SECTION_5, position: 1, parent: { slug: GROUP_5 } }],
            },
          ],
        },
        {
          slug: "akc",
          abbreviation: "AKC",
          groups: [{ slug: "foundation-stock-service", position: 0, children: [] }],
        },
        {
          slug: "jkc",
          abbreviation: "JKC",
          groups: [{ slug: GROUP_5, position: 0, children: [] }],
        },
      ],
    });
  });

  it("gives a club its country in the language asked for, and null where the data names none", async () => {
    expect(
      await executeQuery(`{
        jkc: kennelClub(slug: "jkc", locale: JA) { name country { slug name } websiteUrl }
        fci: kennelClub(slug: "fci", locale: JA) { name country { slug } }
        none: kennelClub(slug: "kc") { slug }
      }`),
    ).toEqual({
      jkc: {
        name: "Japan Kennel Club",
        country: { slug: "japan", name: "日本" },
        websiteUrl: null,
      },
      fci: { name: "国際畜犬連盟", country: null },
      none: null,
    });
  });
});

describe("kennel club names", () => {
  it("marks a club without a name in the language as a fallback", async () => {
    expect(
      await executeQuery(`{
        jkc: kennelClub(slug: "jkc", locale: JA) { name isFallback translatedLocales }
        fci: kennelClub(slug: "fci", locale: JA) { name isFallback translatedLocales }
      }`),
    ).toEqual({
      jkc: { name: "Japan Kennel Club", isFallback: true, translatedLocales: ["EN"] },
      fci: { name: "国際畜犬連盟", isFallback: false, translatedLocales: ["EN", "JA"] },
    });
  });

  it("counts every breed a club recognizes, filed in a group or not, and gives each language's name", async () => {
    // FCI files akita in no group.
    expect(
      await executeQuery(`{
        fci: kennelClub(slug: "fci", locale: JA) {
          breedCount breedIds translations(locales: [JA, EN]) { locale isFallback name }
        }
        jkc: kennelClub(slug: "jkc") { translations(locales: [JA]) { locale isFallback name } }
      }`),
    ).toEqual({
      fci: {
        breedCount: 3,
        breedIds: breedIds("akita", "norwegian-elkhound", "shiba-inu"),
        translations: [
          { locale: "JA", isFallback: false, name: "国際畜犬連盟" },
          { locale: "EN", isFallback: false, name: "Fédération Cynologique Internationale" },
        ],
      },
      jkc: { translations: [{ locale: "JA", isFallback: true, name: "Japan Kennel Club" }] },
    });
  });
});

describe("kennel club groups", () => {
  it("keeps two clubs' groups of the same slug apart", async () => {
    const data = await executeQuery(`{
      fci: kennelClub(slug: "fci") { groups { id name breedIds kennelClub { slug } } }
      jkc: kennelClub(slug: "jkc") { groups { id name breedIds kennelClub { slug } } }
      node(id: "${encodeId("KennelClubGroup", ["jkc", GROUP_5])}") {
        ... on KennelClubGroup { slug name kennelClub { slug } }
      }
    }`);
    expect(data).toEqual({
      fci: {
        groups: [
          {
            id: encodeId("KennelClubGroup", ["fci", GROUP_5]),
            name: "Group 5 - Spitz and primitive types",
            breedIds: breedIds("norwegian-elkhound", "shiba-inu"),
            kennelClub: { slug: "fci" },
          },
        ],
      },
      jkc: {
        groups: [
          {
            id: encodeId("KennelClubGroup", ["jkc", GROUP_5]),
            name: "Group 5: Spitz and Primitive",
            breedIds: breedIds("akita"),
            kennelClub: { slug: "jkc" },
          },
        ],
      },
      node: { slug: GROUP_5, name: "Group 5: Spitz and Primitive", kennelClub: { slug: "jkc" } },
    });
  });

  it("counts the breeds of every group below a group with its own", async () => {
    // norwegian-elkhound is filed in FCI's group 5, shiba-inu in section 5 under it.
    expect(
      await executeQuery(`{
        kennelClub(slug: "fci") {
          groups { breedIds breedCount children { breedIds breedCount } }
        }
      }`),
    ).toEqual({
      kennelClub: {
        groups: [
          {
            breedIds: breedIds("norwegian-elkhound", "shiba-inu"),
            breedCount: 2,
            children: [{ breedIds: breedIds("shiba-inu"), breedCount: 1 }],
          },
        ],
      },
    });
  });

  it("marks a group without texts in the language as a fallback, and gives each language's texts", async () => {
    expect(
      await executeQuery(`{
        jkc: kennelClub(slug: "jkc", locale: JA) { groups { name isFallback translatedLocales } }
        fci: kennelClub(slug: "fci", locale: JA) {
          groups {
            name description isFallback translatedLocales
            translations(locales: [EN]) { locale isFallback name description }
          }
        }
      }`),
    ).toEqual({
      jkc: {
        groups: [
          { name: "Group 5: Spitz and Primitive", isFallback: true, translatedLocales: ["EN"] },
        ],
      },
      fci: {
        groups: [
          {
            name: "グループ5：スピッツ・原始的な犬",
            description: null,
            isFallback: false,
            translatedLocales: ["EN", "JA"],
            translations: [
              {
                locale: "EN",
                isFallback: false,
                name: "Group 5 - Spitz and primitive types",
                description: "Spitz and primitive types.",
              },
            ],
          },
        ],
      },
    });
  });

  it("finds a group at any depth by its club and slug, and none in a club without it", async () => {
    expect(
      await executeQuery(`{
        section: kennelClubGroup(kennelClub: "fci", slug: "${SECTION_5}", locale: JA) {
          id name parent { slug } kennelClub { slug }
        }
        otherClub: kennelClubGroup(kennelClub: "akc", slug: "${GROUP_5}") { id }
      }`),
    ).toEqual({
      section: {
        id: encodeId("KennelClubGroup", ["fci", SECTION_5]),
        name: "セクション5：アジアのスピッツと近縁の犬種",
        parent: { slug: GROUP_5 },
        kennelClub: { slug: "fci" },
      },
      otherClub: null,
    });
  });

  it("returns null for a group id of a club that has no group of that slug", async () => {
    expect(
      await executeQuery(`{
        other: node(id: "${encodeId("KennelClubGroup", ["akc", GROUP_5])}") { id }
        short: node(id: "${encodeId("KennelClubGroup", GROUP_5)}") { id }
        club: node(id: "${encodeId("KennelClub", "jkc")}") { ... on KennelClub { abbreviation } }
      }`),
    ).toEqual({ other: null, short: null, club: { abbreviation: "JKC" } });
  });
});

describe("recognitions", () => {
  it("lists a breed's recognitions in the clubs' order, with no group where the club files it in none", async () => {
    // akita lists AKC before FCI in its data file.
    expect(
      await executeQuery(`{
        breed(slug: "akita") {
          recognitions { kennelClub { slug } group { slug } status standardNumber }
        }
      }`),
    ).toEqual({
      breed: {
        recognitions: [
          { kennelClub: { slug: "fci" }, group: null, status: "RECOGNIZED", standardNumber: "255" },
          {
            kennelClub: { slug: "akc" },
            group: { slug: "foundation-stock-service" },
            status: "FOUNDATION_STOCK",
            standardNumber: null,
          },
          {
            kennelClub: { slug: "jkc" },
            group: { slug: GROUP_5 },
            status: "RECOGNIZED",
            standardNumber: null,
          },
        ],
      },
    });
  });

  it("returns only the recognitions of the clubs named", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "akita", locale: JA) {
          recognitions(kennelClubs: ["jkc", "fci", "kc"]) { kennelClub { slug } group { name } }
        }
      }`),
    ).toEqual({
      breed: {
        recognitions: [
          { kennelClub: { slug: "fci" }, group: null },
          { kennelClub: { slug: "jkc" }, group: { name: "Group 5: Spitz and Primitive" } },
        ],
      },
    });
  });
});
