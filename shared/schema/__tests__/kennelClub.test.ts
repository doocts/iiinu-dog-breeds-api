import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeQuery } from "./executeQuery";
import { createTestDatabase } from "./testDatabase";

const database = createTestDatabase();

beforeAll(async () => {
  await database.prisma.country.create({
    data: { id: 1, slug: "usa", nameEn: "United States of America", nameJa: "アメリカ合衆国" },
  });
  await database.prisma.kennelClub.createMany({
    data: [
      {
        id: 1,
        slug: "akc",
        nameEn: "American Kennel Club",
        nameJa: "アメリカン・ケネル・クラブ",
        abbreviation: "AKC",
        countrySlug: "usa",
      },
      {
        id: 4,
        slug: "fci",
        nameEn: "Fédération Cynologique Internationale",
        nameJa: "国際畜犬連盟",
        abbreviation: "FCI",
      },
    ],
  });
  await database.fillTranslations();
});

afterAll(() => database.close());

describe("kennel club queries", () => {
  it("lists every club with its abbreviation and its country in the requested locale", async () => {
    const data = await executeQuery(
      database.prisma,
      `{ kennelClubList(locale: "ja") { slug name abbreviation country { slug name } } }`,
    );
    expect(data.kennelClubList).toEqual([
      {
        slug: "akc",
        name: "アメリカン・ケネル・クラブ",
        abbreviation: "AKC",
        country: { slug: "usa", name: "アメリカ合衆国" },
      },
      { slug: "fci", name: "国際畜犬連盟", abbreviation: "FCI", country: null },
    ]);
  });

  it.each([`slug: "akc"`, `id: "1"`])("finds a club with its country by %s", async (lookup) => {
    const data = await executeQuery(
      database.prisma,
      `{ kennelClub(${lookup}, locale: "ja") { slug country { name } } }`,
    );
    expect(data.kennelClub).toEqual({ slug: "akc", country: { name: "アメリカ合衆国" } });
  });

  it("lists a club's name in every language", async () => {
    const data = await executeQuery(
      database.prisma,
      `{ kennelClub(slug: "fci") { translations { locale name } } }`,
    );
    expect(data.kennelClub).toEqual({
      translations: [
        { locale: "ja", name: "国際畜犬連盟" },
        { locale: "en", name: "Fédération Cynologique Internationale" },
      ],
    });
  });
});
