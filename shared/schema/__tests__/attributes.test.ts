import { afterAll, describe, expect, it } from "vitest";
import { LOCALES } from "../../registry/locales";
import { encodeId } from "../ids";
import { createTestDatabase } from "./testDatabase";

const database = createTestDatabase();
const { executeQuery } = database;

afterAll(() => database.close());

const breedIds = (...slugs: string[]) => slugs.map((slug) => encodeId("Breed", slug));

describe("attribute lists", () => {
  it("lists a kind's values in the order of its data file, not by name", async () => {
    // In Japanese, black (ブラック) sorts before red (レッド); the file lists red first.
    expect(await executeQuery("{ colors(locale: JA) { slug } }")).toEqual({
      colors: [{ slug: "unknown" }, { slug: "red" }, { slug: "black" }],
    });
  });

  it.each([
    [
      "JA",
      "ASC",
      ["akita-prefecture", "asia-continent", "japan", "norway", "unknown", "europe-continent"],
    ],
    [
      "JA",
      "DESC",
      ["europe-continent", "unknown", "norway", "japan", "asia-continent", "akita-prefecture"],
    ],
    [
      "EN",
      "ASC",
      ["akita-prefecture", "asia-continent", "europe-continent", "japan", "norway", "unknown"],
    ],
  ])(
    "lists a kind with readings by name in %s, %s, when asked",
    async (locale, direction, slugs) => {
      const data = await executeQuery(
        `{ countries(locale: ${locale}, orderBy: { field: NAME, direction: ${direction} }) { slug } }`,
      );
      expect(data.countries).toEqual(slugs.map((slug) => ({ slug })));
    },
  );

  it("lists by position when asked to, as by default", async () => {
    const byPosition = await executeQuery(
      "{ colors(locale: JA, orderBy: { field: POSITION }) { slug } }",
    );
    expect(byPosition).toEqual(await executeQuery("{ colors(locale: JA) { slug } }"));
  });

  it("finds one value by its slug, and returns null for a slug the kind does not have", async () => {
    expect(
      await executeQuery(`{
        small: size(slug: "small") { slug name description }
        large: size(slug: "large") { description }
        medium: size(slug: "medium") { slug }
      }`),
    ).toEqual({
      small: { slug: "small", name: "Small", description: "Dogs that weigh less than 10 kg." },
      large: { description: null },
      medium: null,
    });
  });

  it("answers in English when no locale is given", async () => {
    expect(await executeQuery(`{ size(slug: "small") { name } }`)).toEqual({
      size: { name: "Small" },
    });
  });
});

describe("columns of some kinds", () => {
  it("gives a color its hex codes, and an empty list to a value without any", async () => {
    expect(
      await executeQuery(`{
        black: color(slug: "black") { hexCodes }
        unknown: color(slug: "unknown") { hexCodes }
      }`),
    ).toEqual({ black: { hexCodes: ["#1f1c1b"] }, unknown: { hexCodes: [] } });
  });

  it("gives a country its ISO code and kind, and the unknown country neither", async () => {
    expect(
      await executeQuery(`{
        japan: country(slug: "japan") { isoCode kind }
        asia: country(slug: "asia-continent") { isoCode kind }
        prefecture: country(slug: "akita-prefecture") { isoCode kind }
        unknown: country(slug: "unknown") { isoCode kind }
      }`),
    ).toEqual({
      japan: { isoCode: "JP", kind: "COUNTRY" },
      asia: { isoCode: null, kind: "CONTINENT" },
      prefecture: { isoCode: "JP-05", kind: "SUBDIVISION" },
      unknown: { isoCode: null, kind: null },
    });
  });

  it("gives a value with a reading its reading and heading in the language asked for", async () => {
    expect(
      await executeQuery(`{
        ja: country(slug: "japan", locale: JA) { name reading }
        en: country(slug: "japan") { name reading indexHeading }
      }`),
    ).toEqual({
      ja: { name: "日本", reading: "ニホン" },
      en: { name: "Japan", reading: null, indexHeading: "J" },
    });
  });
});

describe("trees", () => {
  it("returns a value's parent, its children and its ancestors from the top down", async () => {
    expect(
      await executeQuery(`{
        country(slug: "akita-prefecture") {
          parent { slug }
          ancestors { slug }
        }
        asia: country(slug: "asia-continent") { parent { slug } children { slug } }
      }`),
    ).toEqual({
      country: {
        parent: { slug: "japan" },
        ancestors: [{ slug: "asia-continent" }, { slug: "japan" }],
      },
      asia: { parent: null, children: [{ slug: "japan" }] },
    });
  });

  it("counts the breeds of every value below by default, and only its own without descendants", async () => {
    expect(
      await executeQuery(`{
        asia: country(slug: "asia-continent") { breedIds breedCount }
        japan: country(slug: "japan") {
          all: breedIds
          own: breedIds(includeDescendants: false)
          ownCount: breedCount(includeDescendants: false)
        }
      }`),
    ).toEqual({
      asia: { breedIds: breedIds("akita", "shiba-inu"), breedCount: 2 },
      japan: { all: breedIds("akita", "shiba-inu"), own: breedIds("shiba-inu"), ownCount: 1 },
    });
  });
});

describe("breeds of a value", () => {
  it("lists a size's breeds by their size only, not by the kennel club size", async () => {
    // affenpinscher has the kennel club size small and no size.
    expect(await executeQuery(`{ size(slug: "small") { breedIds breedCount } }`)).toEqual({
      size: { breedIds: breedIds("shiba-inu"), breedCount: 1 },
    });
  });

  it("keeps a color and an eye color with the same slug apart", async () => {
    expect(
      await executeQuery(`{
        color(slug: "black") { breedIds }
        eyeColor(slug: "black") { breedIds }
      }`),
    ).toEqual({
      color: { breedIds: breedIds("shiba-inu") },
      eyeColor: { breedIds: breedIds("akita") },
    });
  });
});

describe("node", () => {
  it("finds a value by its id as the type the id names, in the locale asked for", async () => {
    const query = `query ($id: ID!) {
      node(id: $id, locale: JA) { __typename id ... on Attribute { slug name } }
    }`;
    const colorId = encodeId("Color", "black");
    const eyeColorId = encodeId("EyeColor", "black");
    expect(await executeQuery(query, { id: colorId })).toEqual({
      node: { __typename: "Color", id: colorId, slug: "black", name: "ブラック" },
    });
    expect(await executeQuery(query, { id: eyeColorId })).toEqual({
      node: { __typename: "EyeColor", id: eyeColorId, slug: "black", name: "Black" },
    });
  });

  it("returns the id a value's list gives, so node finds it again", async () => {
    const { colors } = (await executeQuery("{ colors { id slug } }")) as {
      colors: { id: string; slug: string }[];
    };
    const black = colors.find((color) => color.slug === "black");
    expect(await executeQuery(`{ node(id: "${black?.id}") { id } }`)).toEqual({
      node: { id: black?.id },
    });
  });

  it("returns null for an id of a type that has no value with that slug", async () => {
    expect(
      await executeQuery("query ($id: ID!) { node(id: $id) { id } }", {
        id: encodeId("Size", "black"),
      }),
    ).toEqual({ node: null });
  });
});

describe("languages", () => {
  it("names a value without a text in the language in English, and says so", async () => {
    expect(
      await executeQuery(`{
        eyeColor(slug: "black", locale: JA) { name isFallback translatedLocales }
        color(slug: "black", locale: JA) { name isFallback translatedLocales }
      }`),
    ).toEqual({
      eyeColor: { name: "Black", isFallback: true, translatedLocales: ["EN"] },
      color: { name: "ブラック", isFallback: false, translatedLocales: ["EN", "JA"] },
    });
  });

  it("lists a value's texts in every language by default, and in the languages named, in their order", async () => {
    expect(
      await executeQuery(`{
        size(slug: "small") {
          all: translations { locale name isFallback }
          named: translations(locales: [JA]) { locale description }
        }
        eyeColor(slug: "black") { translations(locales: [JA, EN]) { locale name isFallback } }
      }`),
    ).toEqual({
      size: {
        // Any other language has no texts of its own and falls back to English.
        all: LOCALES.map(({ enumName }) =>
          enumName === "JA"
            ? { locale: "JA", name: "小型", isFallback: false }
            : { locale: enumName, name: "Small", isFallback: enumName !== "EN" },
        ),
        named: [{ locale: "JA", description: "体重が10kg未満の犬。" }],
      },
      eyeColor: {
        translations: [
          { locale: "JA", name: "Black", isFallback: true },
          { locale: "EN", name: "Black", isFallback: false },
        ],
      },
    });
  });

  it("answers each root field in its own locale, also for the values below it", async () => {
    expect(
      await executeQuery(`{
        en: country(slug: "japan") { name parent { name } children { name } }
        ja: country(slug: "japan", locale: JA) { name parent { name } children { name } }
      }`),
    ).toEqual({
      en: { name: "Japan", parent: { name: "Asia" }, children: [{ name: "Akita Prefecture" }] },
      ja: { name: "日本", parent: { name: "アジア" }, children: [{ name: "秋田県" }] },
    });
  });
});
