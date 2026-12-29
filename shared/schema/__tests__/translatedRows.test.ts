import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeQuery } from "./executeQuery";
import { createTestDatabase } from "./testDatabase";

const database = createTestDatabase();

beforeAll(async () => {
  const { prisma } = database;
  await prisma.size.create({ data: { id: 1, slug: "small", nameEn: "Small", nameJa: "小型" } });
  await prisma.country.createMany({
    data: [
      { id: 1, slug: "japan", nameEn: "Japan", nameJa: "日本", kana: "ニホン" },
      { id: 2, slug: "germany", nameEn: "Germany", nameJa: "ドイツ", kana: "ドイツ" },
    ],
  });
  await prisma.americanKennelClub.create({
    data: { id: 1, slug: "hound-group", nameEn: "Hound Group", nameJa: "ハウンド・グループ" },
  });
  await prisma.disease.createMany({
    data: [
      {
        id: 1,
        slug: "glaucoma",
        nameEn: "Glaucoma",
        nameJa: "緑内障",
        kana: "リョクナイショウ",
        descriptionEn: "Raised pressure in the eye.",
        sourceUrlEn: "https://example.org/glaucoma",
        sourceTitleEn: "Glaucoma in Dogs",
        sourceSiteNameEn: "Example Manual",
      },
      {
        id: 2,
        slug: "bloat",
        nameEn: "Bloat",
        nameJa: "胃拡張・胃捻転",
        kana: "イカクチョウ・イネンテン",
        sourceUrlEn: "https://example.org/bloat",
        sourceTitleEn: "Bloat in Dogs",
        sourceSiteNameEn: "Example Manual",
        sourceUrlJa: "https://example.jp/bloat",
      },
    ],
  });
  await prisma.breed.create({
    data: {
      id: 1,
      slug: "akita",
      nameEn: "Akita",
      nameJa: "秋田犬",
      sizeSlug: "small",
      countrySlug: "japan",
      americanKennelClubSlug: "hound-group",
      diseases: { connect: [{ slug: "glaucoma" }] },
    },
  });
  await database.fillTranslations();
});

afterAll(() => database.close());

const run = (source: string) => executeQuery(database.prisma, source);

describe("names of attributes and diseases in a locale", () => {
  it.each([
    ['size(slug: "small", locale: "ja")', "小型"],
    ['country(id: "2", locale: "ja")', "ドイツ"],
    ['americanKennelClub(slug: "hound-group", locale: "ja")', "ハウンド・グループ"],
    ['disease(slug: "glaucoma", locale: "ja")', "緑内障"],
    ['disease(slug: "glaucoma")', "Glaucoma"],
  ])("%s is named %s", async (lookup, name) => {
    const data = await run(`{ ${lookup} { name } }`);
    expect(Object.values(data)).toEqual([{ name }]);
  });

  it("names a breed's attributes in the breed's locale", async () => {
    const data = await run(
      '{ breed(slug: "akita", locale: "ja") { size { name } country { name } americanKennelClub { name } diseases { edges { node { name } } } } }',
    );
    expect(data.breed).toEqual({
      size: { name: "小型" },
      country: { name: "日本" },
      americanKennelClub: { name: "ハウンド・グループ" },
      diseases: { edges: [{ node: { name: "緑内障" } }] },
    });
  });

  it("names the attributes and kennel club groups of the discovery index in its locale", async () => {
    const data = await run(`{
      breedsDiscoveryIndex(locale: "ja") {
        attributes { sizes { name } countries { name } }
        kennelClubs { americanKennelClubs { name } }
      }
    }`);
    expect(data.breedsDiscoveryIndex).toEqual({
      attributes: { sizes: [{ name: "小型" }], countries: [{ name: "日本" }, { name: "ドイツ" }] },
      kennelClubs: { americanKennelClubs: [{ name: "ハウンド・グループ" }] },
    });
  });

  it.each([
    ["ja", [{ slug: "japan", reading: "ニホン", sortOrder: 2, indexHeading: "ナ" }]],
    ["en", [{ slug: "japan", reading: null, sortOrder: 2, indexHeading: "J" }]],
  ])("gives a country its reading, place and heading in the locale %s", async (locale, japan) => {
    const data = await run(
      `{ countries(locale: "${locale}") { slug reading sortOrder indexHeading } }`,
    );
    expect(
      (data.countries as Array<{ slug: string }>).filter(({ slug }) => slug === "japan"),
    ).toEqual(japan);
  });

  it("lists an attribute's texts in the languages named", async () => {
    const data = await run(
      '{ size(slug: "small") { translations(locales: ["en"]) { locale name } } }',
    );
    expect(data.size).toEqual({ translations: [{ locale: "en", name: "Small" }] });
  });
});

describe("source of a disease in a locale", () => {
  const SOURCE = "sourceUrl sourceTitle sourceSiteName";

  it("is the English source when the locale has none", async () => {
    const data = await run(`{ disease(slug: "glaucoma", locale: "ja") { ${SOURCE} } }`);
    expect(data.disease).toEqual({
      sourceUrl: "https://example.org/glaucoma",
      sourceTitle: "Glaucoma in Dogs",
      sourceSiteName: "Example Manual",
    });
  });

  it("is the locale's own source, without English filled in, when it has part of one", async () => {
    const data = await run(`{ disease(slug: "bloat", locale: "ja") { ${SOURCE} } }`);
    expect(data.disease).toEqual({
      sourceUrl: "https://example.jp/bloat",
      sourceTitle: null,
      sourceSiteName: null,
    });
  });

  it("keeps the source fields of each language as they were", async () => {
    const data = await run(
      '{ disease(slug: "glaucoma", locale: "ja") { sourceUrlJa sourceUrlEn } }',
    );
    expect(data.disease).toEqual({
      sourceUrlJa: null,
      sourceUrlEn: "https://example.org/glaucoma",
    });
  });

  it("lists the disease's texts and sources in every language", async () => {
    const data = await run(
      '{ disease(slug: "glaucoma") { translations { locale name reading sourceUrl } } }',
    );
    expect(data.disease).toEqual({
      translations: [
        {
          locale: "ja",
          name: "緑内障",
          reading: "リョクナイショウ",
          sourceUrl: "https://example.org/glaucoma",
        },
        {
          locale: "en",
          name: "Glaucoma",
          reading: null,
          sourceUrl: "https://example.org/glaucoma",
        },
      ],
    });
  });
});
