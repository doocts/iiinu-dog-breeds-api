import { describe, expect, it } from "vitest";
import {
  aliasTranslationRows,
  breedTranslationRows,
  diseaseTranslationRows,
  masterTranslationRows,
  translationCoverageProblems,
} from "../translation";

const breed = (id: number, nameEn: string, kana: string | null, rest: object = {}) => ({
  id,
  slug: nameEn.toLowerCase().replace(/ /g, "-"),
  nameEn,
  nameJa: `${nameEn}犬`,
  kana,
  descriptionEn: `${nameEn} in English.`,
  descriptionJa: `${nameEn}の説明。`,
  historyEn: `History of ${nameEn}.`,
  historyJa: null,
  featuresEn: null,
  traitsEn: null,
  healthEn: null,
  notesEn: null,
  originEn: null,
  ...rest,
});

const slugsInOrder = (
  rows: Array<{ breedSlug: string; locale: string; sortOrder: number }>,
  locale: string,
) =>
  rows
    .filter((row) => row.locale === locale)
    .sort((a, b) => a.sortOrder - b.sortOrder)
    .map((row) => row.breedSlug);

describe("breedTranslationRows", () => {
  it("sorts Japanese by kana as SQLite does: a breed without kana first, equal kana by id", () => {
    const breeds = [
      breed(1, "Akita", "アキタ"),
      breed(2, "Basenji", null, { nameJa: "バセンジー" }),
      breed(3, "Chin", "アキタ"),
    ];
    expect(slugsInOrder(breedTranslationRows(breeds, ["ja"]), "ja")).toEqual([
      "basenji",
      "akita",
      "chin",
    ]);
  });

  it("fills every value a language lacks with the English one and orders it as English", () => {
    const breeds = [
      breed(1, "Chin", "チン"),
      breed(2, "Akita", "アキタ"),
      breed(3, "Basenji", "バセンジー"),
    ];
    const rows = breedTranslationRows(breeds, ["en", "xx"]);
    const withoutLocale = (locale: string) =>
      rows.filter((row) => row.locale === locale).map(({ locale: _locale, ...row }) => row);

    expect(withoutLocale("xx")).toEqual(withoutLocale("en"));
    expect(withoutLocale("xx")[0]).toMatchObject({
      breedSlug: "chin",
      name: "Chin",
      description: "Chin in English.",
      history: "History of Chin.",
      reading: null,
      sortOrder: 3,
      indexHeading: "C",
    });
  });

  it("fills a value Japanese lacks from English and keeps kana as the reading", () => {
    const [japanese] = breedTranslationRows([breed(1, "Akita", "アキタ")], ["ja"]);
    expect(japanese).toMatchObject({
      name: "Akita犬",
      description: "Akitaの説明。",
      history: "History of Akita.",
      reading: "アキタ",
      indexHeading: "ア",
    });
  });

  // A field name misspelled in the seed, or a column renamed later, must not turn into NULLs.
  it("stops, naming the column, when a row has no English column for a field it translates", () => {
    const { originEn: _originEn, ...withoutOrigin } = breed(1, "Akita", "アキタ");
    expect(() => breedTranslationRows([withoutOrigin], ["ja"])).toThrow(/originEn/);
  });
});

describe("diseaseTranslationRows", () => {
  const disease = (slug: string, sources: object) => ({
    id: 1,
    slug,
    nameEn: slug,
    nameJa: `${slug}症`,
    kana: "ショウ",
    descriptionEn: null,
    descriptionJa: null,
    sourceUrlEn: "https://example.org/en",
    sourceTitleEn: "English title",
    sourceSiteNameEn: "English site",
    sourceUrlJa: null,
    sourceTitleJa: null,
    sourceSiteNameJa: null,
    ...sources,
  });
  const sourceOf = (row: {
    sourceUrl: string | null;
    sourceTitle: string | null;
    sourceSiteName: string | null;
  }) => [row.sourceUrl, row.sourceTitle, row.sourceSiteName];

  it("cites the English source in a language that has none of the three source fields", () => {
    const [japanese] = diseaseTranslationRows([disease("otitis", {})], ["ja"]);
    expect(japanese && sourceOf(japanese)).toEqual([
      "https://example.org/en",
      "English title",
      "English site",
    ]);
  });

  it("keeps a language's own source as it is, even when part of it is missing", () => {
    const [japanese] = diseaseTranslationRows(
      [disease("otitis", { sourceUrlJa: "https://example.jp/", sourceTitleJa: "日本語の題" })],
      ["ja"],
    );
    expect(japanese && sourceOf(japanese)).toEqual(["https://example.jp/", "日本語の題", null]);
  });
});

describe("aliasTranslationRows", () => {
  it("names an alias in English where the language has no name, and leaves out an alias with neither", () => {
    const rows = aliasTranslationRows(
      [
        { id: 1, nameEn: "Japanese Akita", nameJa: "秋田" },
        { id: 2, nameEn: null, nameJa: "大館犬" },
      ],
      ["ja", "en", "xx"],
    );
    expect(rows).toEqual([
      { aliasId: 1, locale: "ja", name: "秋田" },
      { aliasId: 1, locale: "en", name: "Japanese Akita" },
      { aliasId: 1, locale: "xx", name: "Japanese Akita" },
      { aliasId: 2, locale: "ja", name: "大館犬" },
    ]);
  });
});

describe("masterTranslationRows", () => {
  it("sorts Japanese by the name for a table without kana", () => {
    const sizes = [
      {
        id: 1,
        slug: "small",
        nameEn: "Small",
        nameJa: "小型",
        descriptionEn: null,
        descriptionJa: null,
      },
      {
        id: 2,
        slug: "large",
        nameEn: "Large",
        nameJa: "大型",
        descriptionEn: null,
        descriptionJa: null,
      },
    ];
    const rows = masterTranslationRows("Size", sizes, ["ja"]);
    expect(rows.map((row) => [row.model, row.slug, row.sortOrder])).toEqual([
      ["Size", "small", 2],
      ["Size", "large", 1],
    ]);
  });
});

describe("translationCoverageProblems", () => {
  const locales = ["ja", "en"];
  const complete = [
    { target: "Color:black", locale: "ja" },
    { target: "Color:black", locale: "en" },
  ];

  it("finds nothing when every target has a row in every language and every row a target", () => {
    expect(translationCoverageProblems(["Color:black"], complete, locales)).toEqual([]);
  });

  it("names a target that lacks a language", () => {
    expect(translationCoverageProblems(["Color:black"], complete.slice(0, 1), locales)).toEqual([
      "Color:black has no en translation",
    ]);
  });

  it("names a translation whose target does not exist", () => {
    expect(
      translationCoverageProblems(
        ["Color:black"],
        [...complete, { target: "Color:ghost", locale: "en" }],
        locales,
      ),
    ).toEqual(["Color:ghost has a translation but no row to translate"]);
  });
});
