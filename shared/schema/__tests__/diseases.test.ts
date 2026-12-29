import { afterAll, describe, expect, it } from "vitest";
import { encodeId } from "../ids";
import { createTestDatabase } from "./testDatabase";

const database = createTestDatabase();
// Japanese without a diseases file: every Japanese row is a copy of the English one.
const withoutJapanese = createTestDatabase({
  change: (data) => {
    for (const disease of data.diseases) delete disease.translations.ja;
  },
});

afterAll(async () => {
  await database.close();
  await withoutJapanese.close();
});

describe("diseases", () => {
  it("lists the diseases by name in the language asked for, when asked", async () => {
    // In Japanese, hip dysplasia (コカンセツ…) comes before patellar luxation (シツガイコツ…);
    // the file lists patellar luxation first.
    const data = await database.executeQuery(
      "{ byName: diseases(locale: JA, orderBy: { field: NAME }) { slug } byPosition: diseases(locale: JA) { slug } }",
    );
    expect(data).toEqual({
      byName: [{ slug: "hip-dysplasia" }, { slug: "patellar-luxation" }],
      byPosition: [{ slug: "patellar-luxation" }, { slug: "hip-dysplasia" }],
    });
  });

  it("lists the diseases in the order of their data file and finds one by its slug", async () => {
    expect(
      await database.executeQuery(`{
        diseases { slug }
        disease(slug: "hip-dysplasia") { slug name }
        missing: disease(slug: "rabies") { slug }
      }`),
    ).toEqual({
      diseases: [{ slug: "patellar-luxation" }, { slug: "hip-dysplasia" }],
      disease: { slug: "hip-dysplasia", name: "Hip Dysplasia" },
      missing: null,
    });
  });

  it("gives a disease its name, reading and breeds in the language asked for", async () => {
    expect(
      await database.executeQuery(`{
        disease(slug: "patellar-luxation", locale: JA) {
          id name reading description breedIds breedCount
        }
      }`),
    ).toEqual({
      disease: {
        id: encodeId("Disease", "patellar-luxation"),
        name: "膝蓋骨脱臼",
        reading: "シツガイコツダッキュウ",
        description: "膝の皿が正しい位置から外れる病気。",
        breedIds: [encodeId("Breed", "shiba-inu")],
        breedCount: 1,
      },
    });
  });

  it("cites only the sources of the language asked for, never the English ones in their place", async () => {
    expect(
      await database.executeQuery(`{
        en: disease(slug: "patellar-luxation") { sources { url title publisher } }
        ja: disease(slug: "patellar-luxation", locale: JA) { sources { url } }
        jaHip: disease(slug: "hip-dysplasia", locale: JA) { sources { url title publisher } }
      }`),
    ).toEqual({
      en: {
        sources: [
          {
            url: "https://example.org/patellar-luxation",
            title: "Patellar Luxation in Dogs",
            publisher: "Example Veterinary College",
          },
        ],
      },
      ja: { sources: [] },
      jaHip: {
        sources: [
          {
            url: "https://example.jp/hip-dysplasia",
            title: "犬の股関節形成不全",
            publisher: "例の動物病院",
          },
        ],
      },
    });
  });

  it("cites no source in a language that shows the English text", async () => {
    expect(
      await withoutJapanese.executeQuery(`{
        disease(slug: "patellar-luxation", locale: JA) {
          name isFallback translatedLocales sources { url }
        }
      }`),
    ).toEqual({
      disease: {
        name: "Patellar Luxation",
        isFallback: true,
        translatedLocales: ["EN"],
        sources: [],
      },
    });
  });

  it("finds a disease by its id", async () => {
    const id = encodeId("Disease", "hip-dysplasia");
    expect(
      await database.executeQuery(
        "query ($id: ID!) { node(id: $id, locale: JA) { __typename ... on Disease { name } } }",
        { id },
      ),
    ).toEqual({ node: { __typename: "Disease", name: "股関節形成不全" } });
  });
});
