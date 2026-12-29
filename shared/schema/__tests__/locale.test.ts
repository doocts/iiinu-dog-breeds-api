import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { runQuery } from "./executeQuery";
import { createTestDatabase } from "./testDatabase";

const database = createTestDatabase();

beforeAll(async () => {
  await database.prisma.size.create({
    data: { id: 1, slug: "small", nameEn: "Small", nameJa: "小型" },
  });
  await database.prisma.breed.create({
    data: { id: 1, slug: "akita", nameEn: "Akita", nameJa: "秋田犬", kana: "アキタイヌ" },
  });
  await database.fillTranslations();
});

afterAll(() => database.close());

describe("locale argument", () => {
  it.each([
    ["a query", '{ breeds(locale: "fr") { slug } }'],
    ["a field under a row", '{ size(slug: "small") { breeds(locale: "fr") { totalCount } } }'],
    [
      "the languages of translations",
      '{ breed(slug: "akita") { translations(locales: ["ja", "fr"]) { name } } }',
    ],
  ])("rejects a language the API has no data in, given to %s", async (_place, source) => {
    const { errors } = await runQuery(database.prisma, source);
    expect(errors?.map(({ message, extensions }) => ({ message, code: extensions.code }))).toEqual([
      { message: 'Unknown locale "fr". Use one of: ja, en.', code: "BAD_USER_INPUT" },
    ]);
  });

  it("is one of the languages locales lists, in the order translations returns them", async () => {
    const { data } = await runQuery(
      database.prisma,
      '{ locales { code tag name } breed(slug: "akita") { translations { locale } } }',
    );
    expect(data).toEqual({
      locales: [
        { code: "ja", tag: "ja", name: "日本語" },
        { code: "en", tag: "en", name: "English" },
      ],
      breed: { translations: [{ locale: "ja" }, { locale: "en" }] },
    });
  });

  it("answers in English when the locale is left out", async () => {
    const { data } = await runQuery(database.prisma, '{ breed(slug: "akita") { name } }');
    expect(data).toEqual({ breed: { name: "Akita" } });
  });
});
