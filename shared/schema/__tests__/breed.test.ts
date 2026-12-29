import { afterAll, describe, expect, it } from "vitest";
import type { SeedBreed, SeedData } from "../../data/load";
import { LOCALES } from "../../registry/locales";
import { encodeId } from "../ids";
import { createTestDatabase } from "./testDatabase";

const breedIn = (data: SeedData, slug: string): SeedBreed => {
  const breed = data.breeds.find((candidate) => candidate.slug === slug);
  if (!breed) throw new Error(`The fixture has no ${slug}`);
  return breed;
};

/** Cases the fixture tree does not have on its own. */
const addCases = (data: SeedData) => {
  const shiba = breedIn(data, "shiba-inu");
  // Orders that are neither the values' position nor their slugs' or names' spelling.
  data.attributes.colors.push({
    slug: "white",
    hexCodes: ["#ffffff"],
    translations: { en: { name: "White" }, ja: { name: "ホワイト", reading: "ホワイト" } },
  });
  shiba.colors = ["white", "black", "red"];
  data.diseases.push({ slug: "cataract", translations: { en: { name: "Cataract" } } });
  shiba.diseases = ["patellar-luxation", "cataract", "hip-dysplasia"];
  const english = shiba.translations.en;
  if (english) english.alternativeNames = ["Shiba", "Japanese Shiba Inu"];
  // A breed with a front picture only.
  breedIn(data, "akita").images = [{ view: "front", width: 3, height: 5 }];
  // The Japanese text reviewed on another day than the English one.
  const affenpinscher = breedIn(data, "affenpinscher");
  const japanese = affenpinscher.translations.ja;
  if (japanese)
    affenpinscher.translations.ja = { ...japanese, isHumanReviewed: true, updatedAt: "2026-12-23" };
};

const database = createTestDatabase({ change: addCases });
const { executeQuery } = database;

afterAll(() => database.close());

describe("attribute fields", () => {
  it("returns null for a single-valued field the breed has no value in", async () => {
    // affenpinscher has the kennel club size small and no size.
    expect(
      await executeQuery(`{
        breed(slug: "affenpinscher") { size { slug } kennelClubSize { slug } country { slug } }
      }`),
    ).toEqual({ breed: { size: null, kennelClubSize: { slug: "small" }, country: null } });
  });

  it("lists multi-valued fields and diseases in the data's order, in the language asked for", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "shiba-inu", locale: JA) {
          country { slug name }
          colors { slug name }
          diseases { slug }
          roles { slug }
        }
      }`),
    ).toEqual({
      breed: {
        country: { slug: "japan", name: "日本" },
        colors: [
          { slug: "white", name: "ホワイト" },
          { slug: "black", name: "ブラック" },
          { slug: "red", name: "レッド" },
        ],
        diseases: [{ slug: "patellar-luxation" }, { slug: "cataract" }, { slug: "hip-dysplasia" }],
        roles: [],
      },
    });
  });
});

describe("measurements", () => {
  it("returns a range with one end when only one is known, and null when neither is", async () => {
    expect(
      await executeQuery(`{
        akita: breed(slug: "akita") { heightCm { min max } weightKg { min max } lifeExpectancyYears }
        shiba: breed(slug: "shiba-inu") { heightCm { min max } weightKg { min max } lifeExpectancyYears }
      }`),
    ).toEqual({
      akita: { heightCm: { min: 64, max: null }, weightKg: null, lifeExpectancyYears: null },
      shiba: {
        heightCm: { min: 35, max: 41 },
        weightKg: { min: 7, max: 11 },
        lifeExpectancyYears: 13.5,
      },
    });
  });
});

describe("alternative names", () => {
  it("returns the names in the language asked for only, in the data's order", async () => {
    expect(
      await executeQuery(`{
        ja: breed(slug: "shiba-inu", locale: JA) { alternativeNames { name locale } }
        en: breed(slug: "shiba-inu") { alternativeNames { name locale } }
      }`),
    ).toEqual({
      ja: { alternativeNames: [{ name: "しばけん", locale: "JA" }] },
      en: {
        alternativeNames: [
          { name: "Shiba", locale: "EN" },
          { name: "Japanese Shiba Inu", locale: "EN" },
        ],
      },
    });
  });

  it("returns the names of each language named, in that order", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "shiba-inu") { alternativeNames(locales: [JA, EN]) { name locale } }
      }`),
    ).toEqual({
      breed: {
        alternativeNames: [
          { name: "しばけん", locale: "JA" },
          { name: "Shiba", locale: "EN" },
          { name: "Japanese Shiba Inu", locale: "EN" },
        ],
      },
    });
  });

  it("does not fill a language without names of its own with the English ones", async () => {
    // akita has no Japanese file: its name falls back to English, its other names do not.
    expect(
      await executeQuery(`{
        breed(slug: "akita", locale: JA) { name alternativeNames { name } }
      }`),
    ).toEqual({ breed: { name: "Akita", alternativeNames: [] } });
  });
});

describe("images", () => {
  it("builds each picture's URL from the image host and its path, and its alt text from the language's words", async () => {
    expect(
      await executeQuery(`{
        ja: breed(slug: "shiba-inu", locale: JA) { images { view url width height contentType alt } }
        en: breed(slug: "shiba-inu") { image { alt } front: image(view: FRONT) { alt } }
      }`),
    ).toEqual({
      ja: {
        images: [
          {
            view: "SIDE",
            url: "https://images.iiinu.io/breeds/shiba-inu/side.png",
            width: 4,
            height: 3,
            contentType: "image/png",
            alt: "柴犬（横向き）",
          },
          {
            view: "FRONT",
            url: "https://images.iiinu.io/breeds/shiba-inu/front.png",
            width: 3,
            height: 5,
            contentType: "image/png",
            alt: "柴犬（正面）",
          },
        ],
      },
      en: { image: { alt: "Shiba Inu, side view" }, front: { alt: "Shiba Inu, front view" } },
    });
  });

  it("returns null for a view the breed has no picture of", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "akita") { images { view } image { view } front: image(view: FRONT) { view } }
      }`),
    ).toEqual({ breed: { images: [{ view: "FRONT" }], image: null, front: { view: "FRONT" } } });
  });
});

describe("texts", () => {
  it("returns null, not an empty text, for a text the breed does not have", async () => {
    expect(
      await executeQuery(`{
        affenpinscher: breed(slug: "affenpinscher") { description history reading }
        shiba: breed(slug: "shiba-inu", locale: JA) { description features reading indexHeading }
      }`),
    ).toEqual({
      affenpinscher: { description: null, history: null, reading: null },
      shiba: {
        description: "柴犬は日本原産の小型犬種です。",
        features: null,
        reading: "シバイヌ",
        indexHeading: "サ",
      },
    });
  });

  it("gives the review mark of the text in the language asked for, and the later of that text's date and the breed's own", async () => {
    expect(
      await executeQuery(`{
        en: breed(slug: "affenpinscher") { isHumanReviewed updatedAt }
        ja: breed(slug: "affenpinscher", locale: JA) { isHumanReviewed updatedAt }
        fallback: breed(slug: "akita", locale: JA) { isHumanReviewed updatedAt }
      }`),
    ).toEqual({
      en: { isHumanReviewed: false, updatedAt: "2026-12-21" },
      // The Japanese text changed after the breed's own values (2026-12-21).
      ja: { isHumanReviewed: true, updatedAt: "2026-12-23" },
      // The fallback shows the English text and its mark; the breed's own values (2026-12-20)
      // changed after that text (2026-12-19).
      fallback: { isHumanReviewed: true, updatedAt: "2026-12-20" },
    });
  });
});

describe("translations", () => {
  it("marks a language without texts of its own as a fallback and leaves it out of the translated languages", async () => {
    expect(
      await executeQuery(`{
        akita: breed(slug: "akita", locale: JA) { name isFallback translatedLocales }
        shiba: breed(slug: "shiba-inu", locale: JA) { name isFallback translatedLocales }
      }`),
    ).toEqual({
      akita: { name: "Akita", isFallback: true, translatedLocales: ["EN"] },
      shiba: { name: "柴犬", isFallback: false, translatedLocales: ["EN", "JA"] },
    });
  });

  it("returns each language's texts with that language's own marks, in the order named", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "affenpinscher") {
          translations(locales: [JA, EN]) { locale isFallback name reading isHumanReviewed updatedAt }
        }
        akita: breed(slug: "akita") { translations { locale isFallback name } }
      }`),
    ).toEqual({
      breed: {
        translations: [
          {
            locale: "JA",
            isFallback: false,
            name: "アーフェンピンシャー",
            reading: "アーフェンピンシャー",
            isHumanReviewed: true,
            updatedAt: "2026-12-23",
          },
          {
            locale: "EN",
            isFallback: false,
            name: "Affenpinscher",
            reading: null,
            isHumanReviewed: false,
            updatedAt: "2026-12-21",
          },
        ],
      },
      // Akita has English texts only: every other language falls back to them.
      akita: {
        translations: LOCALES.map(({ enumName }) => ({
          locale: enumName,
          isFallback: enumName !== "EN",
          name: "Akita",
        })),
      },
    });
  });
});

describe("slugs", () => {
  it("finds a breed by a slug it had before, and returns its current slug and id", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "akita-inu") { slug id }
        node(id: "${encodeId("Breed", "akita-inu")}") { id ... on Breed { slug } }
      }`),
    ).toEqual({
      breed: { slug: "akita", id: encodeId("Breed", "akita") },
      node: { id: encodeId("Breed", "akita"), slug: "akita" },
    });
  });

  it("returns null for a slug no breed has or had", async () => {
    expect(
      await executeQuery(`{
        breed(slug: "tama") { slug }
        node(id: "${encodeId("Breed", "tama")}") { id }
      }`),
    ).toEqual({ breed: null, node: null });
  });

  it("finds a breed by its id in the language asked for", async () => {
    expect(
      await executeQuery(`{
        node(id: "${encodeId("Breed", "shiba-inu")}", locale: JA) { ... on Breed { name } }
      }`),
    ).toEqual({ node: { name: "柴犬" } });
  });
});

/** Every field of Breed, the attribute fields with their names. */
const WHOLE_BREED = `{
  breed(slug: "shiba-inu", locale: JA) {
    id slug name reading indexHeading
    alternativeNames(locales: [EN, JA]) { name locale }
    description history features traits health notes origin
    size { name } kennelClubSize { name } breedType { name } status { name } coatType { name }
    bodyShape { name } headShape { name } legLength { name } country { name }
    roles { name } colors { name } patterns { name } eyeColors { name } earTypes { name }
    tailTypes { name } diseases { name }
    recognitions { kennelClub { name } group { name } status standardNumber }
    images { view url width height contentType alt } image { url }
    heightCm { min max } weightKg { min max } lifeExpectancyYears
    isHumanReviewed updatedAt translatedLocales isFallback
    translations { locale isFallback name description isHumanReviewed updatedAt }
  }
}`;

/** shiba-inu with 150 colors and 60 other names in each language. */
const crowd = (data: SeedData) => {
  const colors = Array.from({ length: 150 }, (_, index) => `color-${index}`);
  for (const slug of colors) {
    data.attributes.colors.push({
      slug,
      hexCodes: ["#123456"],
      translations: { en: { name: `Color ${slug}` }, ja: { name: `色${slug}`, reading: "イロ" } },
    });
  }
  const shiba = breedIn(data, "shiba-inu");
  shiba.colors = colors;
  for (const text of Object.values(shiba.translations)) {
    text.alternativeNames = Array.from({ length: 60 }, (_, index) => `Name ${index}`);
  }
};

describe("finding a breed by slug", () => {
  /** The statements since `start` that read the Breed table itself. */
  const lookups = (start: number) =>
    database.statements
      .slice(start)
      .filter(({ sql }) => /(FROM|JOIN)\s+([`"]main[`"]\.)?[`"]Breed[`"](\s|$)/.test(sql));

  it.each([
    ["its slug", "shiba-inu"],
    ["a former slug", "akita-inu"],
    ["a slug no breed has", "no-such-breed"],
  ])("by %s reads the breed by its key, in one statement", async (_case, slug) => {
    const start = database.statements.length;
    await database.executeQuery(`{ breed(slug: "${slug}") { slug } }`);
    expect(lookups(start)).toHaveLength(1);
    expect(await database.costlyPlanSteps(start)).toEqual([]);
  });

  it("reads a page's rows by key and in the order they are stored, sorting nothing", async () => {
    const start = database.statements.length;
    await database.executeQuery(`{ breeds(locale: JA) { nodes {
      name description alternativeNames { name } colors { slug } size { slug } diseases { slug }
      images { url } recognitions { status } translatedLocales
    } } }`);
    const breedKeyed = (sql: string) => sql.includes("json_each");
    expect(
      database.statements.slice(start).filter(({ sql }) => breedKeyed(sql)).length,
    ).toBeGreaterThan(5);
    expect(await database.costlyPlanSteps(start, breedKeyed)).toEqual([]);
  });

  it("reads aliased breeds and nodes together", async () => {
    const start = database.statements.length;
    const data = await database.executeQuery(`{
      a: breed(slug: "shiba-inu") { slug }
      b: breed(slug: "akita-inu") { slug }
      c: breed(slug: "no-such-breed") { slug }
      d: node(id: "${encodeId("Breed", "affenpinscher")}") { id }
    }`);
    expect(data).toMatchObject({ a: { slug: "shiba-inu" }, b: { slug: "akita" }, c: null });
    expect(data.d).not.toBeNull();
    expect(lookups(start)).toHaveLength(1);
  });
});

describe("statements a breed sends", () => {
  const crowded = createTestDatabase({ change: crowd });
  afterAll(() => crowded.close());

  it("are as few for a breed with hundreds of values and names as for one with a handful, and bind few values each", async () => {
    const few = await database.measureQuery(WHOLE_BREED);
    const many = await crowded.measureQuery(WHOLE_BREED);

    expect((many.data.breed as { colors: unknown[] }).colors).toHaveLength(150);
    expect(many.queries).toBe(few.queries);
    // The breed (by slug or former slug), which languages it has, its names, attribute links,
    // diseases, pictures and recognitions (7); its headings and texts in each language, since
    // the document asks for its translations in every language (2 each); the languages (1); and
    // the attribute values, diseases, kennel clubs and groups, each with its Japanese texts (8).
    expect(many.queries).toBeLessThanOrEqual(16 + 2 * LOCALES.length);
    expect(many.maxBoundValues).toBeLessThanOrEqual(100);
  });
});
