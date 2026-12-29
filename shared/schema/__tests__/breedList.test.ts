import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { executeQuery } from "./executeQuery";
import { createTestDatabase } from "./testDatabase";

const database = createTestDatabase();

/** Longer than the filter's cap of 100 characters. */
const LONG_DESCRIPTION =
  "A small dog from the mountains of central Japan, kept for hunting birds and small game in thick brush for centuries.";

beforeAll(async () => {
  await database.prisma.breed.createMany({
    data: [
      {
        id: 1,
        slug: "akita",
        nameEn: "Akita",
        nameJa: "秋田犬",
        kana: "アキタイヌ",
        isHumanReviewed: true,
        updatedAt: "2026-10-02",
        descriptionEn: "A large spitz.",
        descriptionJa: "大型のスピッツ。",
        historyEn: "Bred in Odate.",
        historyJa: "大館で生まれた。",
        healthEn: "Prone to bloat.",
        healthJa: "胃捻転に注意。",
      },
      {
        id: 2,
        slug: "beagle",
        nameEn: "Beagle",
        nameJa: "ビーグル",
        kana: "ビーグル",
        descriptionEn: "A small hound.",
        descriptionJa: "小型のハウンド。",
      },
      // Sorts between the other two in kana but last by English name.
      {
        id: 3,
        slug: "shiba",
        nameEn: "Shiba",
        nameJa: "柴犬",
        kana: "シバイヌ",
        descriptionEn: LONG_DESCRIPTION,
        descriptionJa: "山地の小型犬。",
      },
    ],
  });
  await database.fillTranslations();
});

afterAll(() => database.close());

/** The statements of one query. */
let firstStatement = 0;
beforeEach(() => {
  firstStatement = database.statements.length;
});
const statementsSent = () => database.statements.slice(firstStatement);

const LONG_TEXT_COLUMN = /`(history|features|traits|health|notes|origin)(En|Ja)?`/g;
const longTextColumnsRead = () =>
  [...new Set(statementsSent().flatMap((sql) => sql.match(LONG_TEXT_COLUMN) ?? []))]
    .map((column) => column.replaceAll("`", ""))
    .sort();

const listBreeds = async (selection: string, args = "") =>
  (await executeQuery(database.prisma, `{ breeds${args} { ${selection} } }`)).breeds;

const slugsOf = (breeds: unknown) => (breeds as Array<{ slug: string }>).map(({ slug }) => slug);

describe("long texts in a breed list", () => {
  it.each([
    ["en", "Bred in Odate."],
    ["ja", "大館で生まれた。"],
  ])("returns a text in the locale %s", async (locale, history) => {
    const breeds = await listBreeds("slug history", `(locale: "${locale}")`);
    expect(breeds).toContainEqual({ slug: "akita", history });
  });

  it("returns the text of one language asked for by its own field", async () => {
    expect(await listBreeds("slug healthJa")).toContainEqual({
      slug: "akita",
      healthJa: "胃捻転に注意。",
    });
  });

  it("returns a text asked for through a fragment", async () => {
    const data = await executeQuery(
      database.prisma,
      "{ breeds { ...Texts } } fragment Texts on Breed { slug history historyEn }",
    );
    expect(data.breeds).toContainEqual({
      slug: "akita",
      history: "Bred in Odate.",
      historyEn: "Bred in Odate.",
    });
  });

  it("returns a text in the breeds of the discovery index", async () => {
    const data = await executeQuery(
      database.prisma,
      '{ breedsDiscoveryIndex(locale: "ja") { breeds { slug history } } }',
    );
    expect(data.breedsDiscoveryIndex).toEqual({
      breeds: [
        { slug: "akita", history: "大館で生まれた。" },
        { slug: "shiba", history: "" },
        { slug: "beagle", history: "" },
      ],
    });
  });

  it.each(["history", "features", "traits", "health", "notes", "origin"])(
    "reads %s, and its columns of each language when asked for, and no other long text",
    async (field) => {
      await listBreeds(field);
      await listBreeds(`${field}En ${field}Ja`);
      expect(longTextColumnsRead()).toEqual([field, `${field}En`, `${field}Ja`]);
    },
  );

  // They are most of a breed's data, and reading too much overloaded the database.
  it("reads no long text when none is asked for, in the list or in its translations", async () => {
    await listBreeds("slug name description translations { name description }");
    expect(longTextColumnsRead()).toEqual([]);
  });
});

describe("filter of a breed list", () => {
  it.each([
    ["the reading, on a Japanese page", "ja", "アキタ", ["akita"]],
    ["the English name, on a Japanese page", "ja", "Akit", ["akita"]],
    ["a word of the Japanese description, on a Japanese page", "ja", "スピッツ", ["akita"]],
    ["a word of the English description, on an English page", "en", "spitz", ["akita"]],
    ["a word only the English description has, on a Japanese page", "ja", "spitz", []],
    ["a word only the Japanese name has, on an English page", "en", "秋田", []],
  ])("finds by %s", async (_case, locale, filter, slugs) => {
    expect(slugsOf(await listBreeds("slug", `(locale: "${locale}", filter: "${filter}")`))).toEqual(
      slugs,
    );
  });

  it("searches by the first 100 characters of a longer filter", async () => {
    const filter = `${LONG_DESCRIPTION.slice(0, 100)} and words the breed's texts do not hold`;
    expect(slugsOf(await listBreeds("slug", `(locale: "en", filter: "${filter}")`))).toEqual([
      "shiba",
    ]);
  });

  it("returns every breed when the filter is only blanks", async () => {
    expect(await listBreeds("slug", '(filter: "  ")')).toHaveLength(3);
  });

  it("narrows the breeds of the discovery index by the filter", async () => {
    const data = await executeQuery(
      database.prisma,
      '{ breedsDiscoveryIndex(locale: "en", filter: "Akit") { breeds { slug } } }',
    );
    expect(data.breedsDiscoveryIndex).toEqual({ breeds: [{ slug: "akita" }] });
  });
});

describe("order of a breed list", () => {
  it.each([
    ["the reading in Japanese", '(locale: "ja")', ["akita", "shiba", "beagle"]],
    ["the name in English", '(locale: "en")', ["akita", "beagle", "shiba"]],
    [
      "the name in English, descending",
      '(locale: "en", sort: "desc")',
      ["shiba", "beagle", "akita"],
    ],
  ])("orders a breed list by %s", async (_order, args, slugs) => {
    expect(slugsOf(await listBreeds("slug", args))).toEqual(slugs);
  });

  it.each([
    ["ja", { reading: "シバイヌ", sortOrder: 2, indexHeading: "サ" }],
    ["en", { reading: null, sortOrder: 3, indexHeading: "S" }],
  ])("gives each breed its reading, place and heading in the locale %s", async (locale, shiba) => {
    const breeds = await listBreeds("slug reading sortOrder indexHeading", `(locale: "${locale}")`);
    expect(breeds).toContainEqual({ slug: "shiba", ...shiba });
  });
});

describe("review state in a breed list", () => {
  it("returns isHumanReviewed and updatedAt in every breed list row", async () => {
    expect(await listBreeds("slug isHumanReviewed updatedAt")).toContainEqual({
      slug: "akita",
      isHumanReviewed: true,
      updatedAt: "2026-10-02",
    });
  });
});
