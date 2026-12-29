import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeQuery } from "./executeQuery";
import { createTestDatabase } from "./testDatabase";

const database = createTestDatabase();

beforeAll(async () => {
  await database.prisma.breed.create({
    data: {
      id: 1,
      slug: "akita",
      nameEn: "Akita",
      nameJa: "秋田犬",
      kana: "アキタイヌ",
      descriptionEn: "A large spitz.",
      historyEn: "Bred in Odate.",
      historyJa: "大館で生まれた。",
      aliases: {
        create: [
          { id: 1, nameEn: "Akita Inu", nameJa: "アキタ・イヌ" },
          { id: 2, nameEn: "Great Japanese Dog" },
          { id: 3 },
        ],
      },
      media: { create: [{ url: "akita/side.webp", altEn: "Akita", altJa: "秋田犬" }] },
    },
  });
  await database.fillTranslations();
});

afterAll(() => database.close());

const breed = async (selection: string, locale = "ja") =>
  (
    await executeQuery(
      database.prisma,
      `{ breed(slug: "akita", locale: "${locale}") { ${selection} } }`,
    )
  ).breed;

describe("a breed in a locale", () => {
  it("returns the texts of the locale and keeps the fields of each language as they were", async () => {
    expect(await breed("name history description nameEn kana descriptionJa")).toEqual({
      name: "秋田犬",
      history: "大館で生まれた。",
      description: "A large spitz.",
      nameEn: "Akita",
      kana: "アキタイヌ",
      descriptionJa: null,
    });
  });

  it("names each alias in the locale, in English when the locale has no name, or not at all", async () => {
    expect(await breed("aliases { name nameJa }")).toEqual({
      aliases: [
        { name: "アキタ・イヌ", nameJa: "アキタ・イヌ" },
        { name: "Great Japanese Dog", nameJa: null },
        { name: null, nameJa: null },
      ],
    });
  });

  it.each([
    ["ja", "秋田犬"],
    ["en", "Akita"],
  ])("gives an image the breed's name in the locale %s as its alt text", async (locale, alt) => {
    expect(await breed("media { alt }", locale)).toEqual({ media: [{ alt }] });
  });
});

describe("translations of a breed", () => {
  it("lists every language in the order of the locale list when none is named", async () => {
    expect(await breed("translations { locale name reading }")).toEqual({
      translations: [
        { locale: "ja", name: "秋田犬", reading: "アキタイヌ" },
        { locale: "en", name: "Akita", reading: null },
      ],
    });
  });

  it("lists the languages named, in their order", async () => {
    expect(await breed('translations(locales: ["en", "ja"]) { locale history }')).toEqual({
      translations: [
        { locale: "en", history: "Bred in Odate." },
        { locale: "ja", history: "大館で生まれた。" },
      ],
    });
  });
});
