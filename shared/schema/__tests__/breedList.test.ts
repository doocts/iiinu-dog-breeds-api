import { afterAll, describe, expect, it } from "vitest";
import type { SeedBreed, SeedData } from "../../data/load";
import { ATTRIBUTE_KINDS } from "../../registry/attributes";
import { createTestDatabase, type TestDatabase } from "./testDatabase";

/*
 * The fixture tree has four breeds. By name in English: affenpinscher, akita,
 * norwegian-elkhound, shiba-inu. In Japanese: affenpinscher (ア), shiba-inu (サ),
 * norwegian-elkhound (ナ), then akita, a fallback row under its Latin heading. By the date
 * Breed.updatedAt returns (the later of the breed's own and its text's): akita 2026-12-20,
 * affenpinscher and norwegian-elkhound 2026-12-21, shiba-inu 2026-12-22.
 */

const breedIn = (data: SeedData, slug: string): SeedBreed => {
  const breed = data.breeds.find((candidate) => candidate.slug === slug);
  if (!breed) throw new Error(`The fixture has no ${slug}`);
  return breed;
};

/** The Japanese text of affenpinscher reviewed, unlike its English one. */
const reviewJapanese = (data: SeedData) => {
  const affenpinscher = breedIn(data, "affenpinscher");
  const japanese = affenpinscher.translations.ja;
  if (japanese) affenpinscher.translations.ja = { ...japanese, isHumanReviewed: true };
};

const database = createTestDatabase({ change: reviewJapanese });
const { executeQuery, runQuery } = database;

afterAll(() => database.close());

type PageInfo = {
  hasNextPage: boolean;
  hasPreviousPage: boolean;
  startCursor: string | null;
  endCursor: string | null;
};
type Connection = {
  edges: { cursor: string; node: { slug: string } }[];
  nodes: { slug: string }[];
  pageInfo: PageInfo;
  totalCount: number;
};

const CONNECTION = `
  edges { cursor node { slug } }
  nodes { slug }
  pageInfo { hasNextPage hasPreviousPage startCursor endCursor }
  totalCount
`;

/** The root `breeds` connection with these arguments (GraphQL syntax, without parentheses). */
const breeds = async (args: string): Promise<Connection> => {
  const data = await executeQuery(`{ breeds${args ? `(${args})` : ""} { ${CONNECTION} } }`);
  return data.breeds as Connection;
};

const slugsOf = (connection: Connection) => connection.nodes.map((node) => node.slug);

/** The slugs of every breed `breeds` returns with these arguments, from one big page. */
const allSlugs = async (args: string) =>
  slugsOf(await breeds(args ? `${args}, first: 2000` : "first: 2000"));

const errorCodes = async (document: string) => {
  const { errors } = await runQuery(document);
  return errors?.map((error) => error.extensions.code);
};

describe("paging", () => {
  it("pages forward with first and after, and says where the page stands", async () => {
    const first = await breeds("first: 2");
    expect(slugsOf(first)).toEqual(["affenpinscher", "akita"]);
    expect(first.edges.map((edge) => edge.node.slug)).toEqual(slugsOf(first));
    expect(first.pageInfo).toMatchObject({ hasNextPage: true, hasPreviousPage: false });
    expect(first.pageInfo.startCursor).toBe(first.edges[0]?.cursor);
    expect(first.pageInfo.endCursor).toBe(first.edges[1]?.cursor);

    const next = await breeds(`first: 2, after: "${first.pageInfo.endCursor}"`);
    expect(slugsOf(next)).toEqual(["norwegian-elkhound", "shiba-inu"]);
    expect(next.pageInfo).toMatchObject({ hasNextPage: false, hasPreviousPage: true });
    expect(next.totalCount).toBe(4);
  });

  it("has no next page when first is exactly the number of breeds left, and one when it is one fewer", async () => {
    expect((await breeds("first: 4")).pageInfo.hasNextPage).toBe(false);
    expect((await breeds("first: 3")).pageInfo.hasNextPage).toBe(true);
  });

  it("pages backward with last and before", async () => {
    const last = await breeds("last: 2");
    expect(slugsOf(last)).toEqual(["norwegian-elkhound", "shiba-inu"]);
    expect(last.pageInfo).toMatchObject({ hasNextPage: false, hasPreviousPage: true });

    const previous = await breeds(`last: 2, before: "${last.pageInfo.startCursor}"`);
    expect(slugsOf(previous)).toEqual(["affenpinscher", "akita"]);
    expect(previous.pageInfo).toMatchObject({ hasNextPage: true, hasPreviousPage: false });
  });

  it("returns the breeds between after and before when both are given", async () => {
    const all = await breeds("");
    const [affenpinscher, , , shiba] = all.edges;
    const between = await breeds(`after: "${affenpinscher?.cursor}", before: "${shiba?.cursor}"`);
    expect(slugsOf(between)).toEqual(["akita", "norwegian-elkhound"]);
    expect(between.pageInfo).toMatchObject({ hasNextPage: true, hasPreviousPage: true });
  });

  it("returns no breeds for first: 0, with the count and the pages around it", async () => {
    expect(await breeds("first: 0")).toEqual({
      edges: [],
      nodes: [],
      pageInfo: { hasNextPage: true, hasPreviousPage: false, startCursor: null, endCursor: null },
      totalCount: 4,
    });
  });

  it.each([
    ["first and last together", "first: 1, last: 1"],
    ["a negative first", "first: -1"],
    ["a last above 2,000", "last: 2001"],
    ["a malformed cursor", `after: "not-a-cursor"`],
    ["a cursor that decodes to something else", `after: "${btoa("[1,2]").replace(/=+$/, "")}"`],
    ...["2026-02-30", "9999-99-99"].map((date) => [
      `a date cursor of ${date}, which is no date`,
      `orderBy: { field: UPDATED_AT }, after: "${btoa(JSON.stringify(["UPDATED_AT", "ASC", "en", date, "akita"])).replace(/=+$/, "")}"`,
    ]),
  ])("rejects %s as bad input", async (_case, args) => {
    expect(await errorCodes(`{ breeds(${args}) { totalCount } }`)).toEqual(["BAD_USER_INPUT"]);
  });

  it("rejects a cursor made for another order or another language", async () => {
    const { pageInfo } = await breeds("first: 1");
    const cursor = pageInfo.endCursor;
    expect(
      await errorCodes(
        `{ breeds(after: "${cursor}", orderBy: { field: UPDATED_AT }) { totalCount } }`,
      ),
    ).toEqual(["BAD_USER_INPUT"]);
    expect(
      await errorCodes(
        `{ breeds(after: "${cursor}", orderBy: { field: NAME, direction: DESC }) { totalCount } }`,
      ),
    ).toEqual(["BAD_USER_INPUT"]);
    expect(await errorCodes(`{ breeds(after: "${cursor}", locale: JA) { totalCount } }`)).toEqual([
      "BAD_USER_INPUT",
    ]);
  });
});

describe("cursors after the data is reloaded", () => {
  const withAidi = (data: SeedData) => {
    const template = breedIn(data, "affenpinscher");
    data.breeds.push({
      ...template,
      slug: "aidi",
      translations: { en: { ...template.translations.en, name: "Aidi", alternativeNames: [] } },
    } as SeedBreed);
  };
  const withoutAkita = (data: SeedData) => {
    withAidi(data);
    data.breeds = data.breeds.filter((breed) => breed.slug !== "akita");
  };
  const reloaded: TestDatabase[] = [];
  afterAll(() => Promise.all(reloaded.map((other) => other.close())));

  const afterAkitaIn = async (change: (data: SeedData) => void) => {
    const { pageInfo } = await breeds("first: 2");
    const other = createTestDatabase({ change });
    reloaded.push(other);
    const data = await other.executeQuery(
      `{ breeds(after: "${pageInfo.endCursor}") { nodes { slug } } }`,
    );
    return slugsOf(data.breeds as Connection);
  };

  it("continue after the same breed when a breed before it moves every place", async () => {
    // Aidi comes between affenpinscher and akita, so akita's place in the order changes.
    expect(await afterAkitaIn(withAidi)).toEqual(["norwegian-elkhound", "shiba-inu"]);
  });

  it("continue where the breed would be when the breed is gone", async () => {
    expect(await afterAkitaIn(withoutAkita)).toEqual(["norwegian-elkhound", "shiba-inu"]);
  });

  // In Japanese the name order (affenpinscher, shiba-inu, norwegian-elkhound, akita) is not the
  // slug order, so a cursor that fell back on slugs would land in the wrong place.
  const removing = (slug: string) => (data: SeedData) => {
    data.breeds = data.breeds.filter((breed) => breed.slug !== slug);
  };

  it.each(["ASC", "DESC"])(
    "point between the same breeds, %s, when the cursor's breed or one before or after it is removed",
    async (direction) => {
      const args = `locale: JA, orderBy: { field: NAME, direction: ${direction} }`;
      const { edges } = await breeds(`${args}, first: 10`);
      const order = edges.map((edge) => edge.node.slug);
      expect(order).toHaveLength(4);
      for (const removed of order) {
        const other = createTestDatabase({ change: removing(removed) });
        reloaded.push(other);
        for (const [place, { cursor }] of edges.entries()) {
          const data = await other.executeQuery(`{
            after: breeds(${args}, after: "${cursor}") { nodes { slug } }
            before: breeds(${args}, before: "${cursor}") { nodes { slug } }
          }`);
          const left = (slugs: string[]) => slugs.filter((slug) => slug !== removed);
          expect({
            removed,
            cursorOf: order[place],
            after: slugsOf(data.after as Connection),
          }).toEqual({
            removed,
            cursorOf: order[place],
            after: left(order.slice(place + 1)),
          });
          expect({
            removed,
            cursorOf: order[place],
            before: slugsOf(data.before as Connection),
          }).toEqual({
            removed,
            cursorOf: order[place],
            before: left(order.slice(0, place)),
          });
        }
      }
    },
  );
});

describe("order", () => {
  it("follows the language's alphabetical order by name, either way", async () => {
    expect(await allSlugs("locale: JA")).toEqual([
      "affenpinscher",
      "shiba-inu",
      "norwegian-elkhound",
      "akita",
    ]);
    expect(await allSlugs("locale: JA, orderBy: { field: NAME, direction: DESC }")).toEqual([
      "akita",
      "norwegian-elkhound",
      "shiba-inu",
      "affenpinscher",
    ]);
  });

  it("orders by the date Breed.updatedAt returns, breaking ties by slug, either way", async () => {
    expect(await allSlugs("orderBy: { field: UPDATED_AT }")).toEqual([
      "akita",
      "affenpinscher",
      "norwegian-elkhound",
      "shiba-inu",
    ]);
    expect(await allSlugs("orderBy: { field: UPDATED_AT, direction: DESC }")).toEqual([
      "shiba-inu",
      "norwegian-elkhound",
      "affenpinscher",
      "akita",
    ]);
  });

  it("continues a page split inside a tie, either way", async () => {
    // affenpinscher and norwegian-elkhound share their date.
    for (const [direction, expected] of [
      [
        "ASC",
        [
          ["akita", "affenpinscher"],
          ["norwegian-elkhound", "shiba-inu"],
        ],
      ],
      [
        "DESC",
        [
          ["shiba-inu", "norwegian-elkhound"],
          ["affenpinscher", "akita"],
        ],
      ],
    ] as const) {
      const orderBy = `orderBy: { field: UPDATED_AT, direction: ${direction} }`;
      const first = await breeds(`${orderBy}, first: 2`);
      const next = await breeds(`${orderBy}, first: 2, after: "${first.pageInfo.endCursor}"`);
      expect([slugsOf(first), slugsOf(next)]).toEqual(expected);
    }
  });
});

describe("filter", () => {
  it("counts every breed that matches, not only the page", async () => {
    const page = await breeds(`filter: { sizes: ["large"] }, first: 1`);
    expect(slugsOf(page)).toEqual(["akita"]);
    expect(page.totalCount).toBe(2);
  });

  it("matches any value within a key and every key across keys", async () => {
    expect(await allSlugs(`filter: { sizes: ["small", "large"] }`)).toEqual([
      "akita",
      "norwegian-elkhound",
      "shiba-inu",
    ]);
    expect(await allSlugs(`filter: { sizes: ["large"], countries: ["asia-continent"] }`)).toEqual([
      "akita",
    ]);
  });

  it("includes the countries below a country unless told not to", async () => {
    // akita comes from akita-prefecture, in japan, in asia-continent.
    expect(await allSlugs(`filter: { countries: ["asia-continent"] }`)).toEqual([
      "akita",
      "shiba-inu",
    ]);
    expect(
      await allSlugs(`filter: { countries: ["japan"], includeDescendantCountries: false }`),
    ).toEqual(["shiba-inu"]);
  });

  it("includes the roles below a role", async () => {
    // norwegian-elkhound has hound, below hunting.
    expect(await allSlugs(`filter: { roles: ["hunting"] }`)).toEqual([
      "akita",
      "norwegian-elkhound",
    ]);
  });

  it("treats an empty list as no constraint, an unknown slug as matching nothing and unknown as a value", async () => {
    expect(await allSlugs(`filter: { sizes: [] }`)).toHaveLength(4);
    expect(await allSlugs(`filter: { sizes: ["huge"] }`)).toEqual([]);
    expect(await allSlugs(`filter: { statuses: ["unknown"] }`)).toEqual(["norwegian-elkhound"]);
  });

  it("filters by disease, by recognizing club and by a club's group with the groups below it", async () => {
    expect(await allSlugs(`filter: { diseases: ["patellar-luxation"] }`)).toEqual(["shiba-inu"]);
    expect(await allSlugs(`filter: { recognizedBy: ["akc"] }`)).toEqual(["akita"]);
    // shiba-inu is filed in FCI's section 5, below group 5.
    const group5 = `kennelClub: "fci", slug: "group-5-spitz-and-primitive-types"`;
    expect(await allSlugs(`filter: { kennelClubGroup: { ${group5} } }`)).toEqual([
      "norwegian-elkhound",
      "shiba-inu",
    ]);
    expect(
      await allSlugs(
        `filter: { kennelClubGroup: { kennelClub: "akc", slug: "group-5-spitz-and-primitive-types" } }`,
      ),
    ).toEqual([]);
  });

  it("filters by the review mark of the texts in the language asked for", async () => {
    expect(await allSlugs(`filter: { isHumanReviewed: true }`)).toEqual(["akita", "shiba-inu"]);
    expect(await allSlugs(`filter: { isHumanReviewed: true }, locale: JA`)).toEqual([
      "affenpinscher",
      "shiba-inu",
      "akita",
    ]);
  });
});

describe("search", () => {
  it.each([
    ["the name in the language asked for, in any case", `"ELK"`, "EN", ["norwegian-elkhound"]],
    ["an other name in the language asked for", `"elghund"`, "EN", ["norwegian-elkhound"]],
    ["the reading", `"シバ"`, "JA", ["shiba-inu"]],
    ["an other name in Japanese", `"しばけん"`, "JA", ["shiba-inu"]],
    ["the English name in another language", `"inu"`, "JA", ["shiba-inu"]],
    ["not the other names of another language", `"elghund"`, "JA", []],
    [
      "nothing for a blank term",
      `"  "`,
      "EN",
      ["affenpinscher", "akita", "norwegian-elkhound", "shiba-inu"],
    ],
  ])("matches %s", async (_case, term, locale, expected) => {
    expect(await allSlugs(`search: ${term}, locale: ${locale}`)).toEqual(expected);
  });

  describe("folding", () => {
    const withNames = (data: SeedData) => {
      const template = breedIn(data, "norwegian-elkhound");
      const { en, ja } = template.translations;
      if (!ja) throw new Error("The fixture's norwegian-elkhound has no Japanese text");
      data.breeds.push(
        {
          ...template,
          slug: "kromfohrlander",
          formerSlugs: [],
          translations: { en: { ...en, name: "Kromfohrländer", alternativeNames: [] } },
        } as SeedBreed,
        {
          ...template,
          slug: "yorkshire-terrier",
          formerSlugs: [],
          translations: {
            en: { ...en, name: "Yorkshire Terrier", alternativeNames: [] },
            ja: {
              ...ja,
              name: "ヨークシャー・テリア",
              reading: "ヨークシャー・テリア",
              alternativeNames: [],
            },
          },
        } as SeedBreed,
        ...[
          ["aqualate-spaniel", "Aqualate Spaniel", "アクアレート・スパニエル"],
          ["alano-espanol", "Alano Español", "アラノ・エスパニョール"],
          ["greyhound", "Greyhound", "グレイハウンド"],
        ].map(
          ([slug, name, japanese]) =>
            ({
              ...template,
              slug,
              formerSlugs: [],
              translations: {
                en: { ...en, name, alternativeNames: [] },
                ja: { ...ja, name: japanese, reading: japanese, alternativeNames: [] },
              },
            }) as SeedBreed,
        ),
      );
    };
    const named = createTestDatabase({ change: withNames });
    afterAll(() => named.close());

    it.each([
      ["hiragana as katakana", "てりあ", "JA", ["yorkshire-terrier"]],
      ["half-width kana as full-width", "ｼﾊﾞ", "JA", ["shiba-inu"]],
      ["full-width Latin letters as ASCII", "ＳＨＩＢＡ", "EN", ["shiba-inu"]],
      ["letters without their accents", "kromfohrlander", "EN", ["kromfohrlander"]],
      ["any mix of cases, accented letters too", "kROMFOHRLÄnder", "EN", ["kromfohrlander"]],
      [
        "kana without the middle dot between words",
        "ヨークシャーテリア",
        "JA",
        ["yorkshire-terrier"],
      ],
      [
        "a space or a half-width dot where the name has a middle dot",
        "ﾖｰｸｼｬｰ ﾃﾘｱ",
        "JA",
        ["yorkshire-terrier"],
      ],
      ["letters without the space between words", "yorkshireterrier", "EN", ["yorkshire-terrier"]],
      ["a hyphen where the name has a space", "yorkshire-terrier", "EN", ["yorkshire-terrier"]],
      ["not the words in another order", "テリアヨークシャー", "JA", []],
      // Without the separators, a term matches only from the start of a word.
      [
        "not across the end of one word and the start of the next",
        "españ",
        "EN",
        ["alano-espanol"],
      ],
      ["not across words in kana either", "トスパ", "JA", []],
      ["the start of a word without the separators", "spaniel", "EN", ["aqualate-spaniel"]],
      ["within one word, as written", "ハウンド", "JA", ["greyhound", "norwegian-elkhound"]],
      ["a separator at the end of a term only at the end of a word", "o-", "EN", ["alano-espanol"]],
      [
        "a separator alone where a name has one",
        "-",
        "EN",
        [
          "alano-espanol",
          "aqualate-spaniel",
          "norwegian-elkhound",
          "shiba-inu",
          "yorkshire-terrier",
        ],
      ],
      // Voicing marks tell kana apart (シバ is not シハ), unlike accents on Latin letters.
      ["kana without their voicing marks as different kana", "シハ", "JA", []],
    ])("matches %s", async (_case, term, locale, expected) => {
      const data = await named.executeQuery(
        `{ breeds(search: ${JSON.stringify(term)}, locale: ${locale}) { nodes { slug } } }`,
      );
      expect(slugsOf(data.breeds as Connection)).toEqual(expected);
    });
  });

  it("combines with a filter, and counts what both match", async () => {
    const page = await breeds(`search: "a", filter: { sizes: ["large"] }, first: 1`);
    expect(slugsOf(page)).toEqual(["akita"]);
    expect(page.totalCount).toBe(2);
  });
});

describe("the breeds of a value", () => {
  const nodes = (value: unknown) =>
    (value as { breeds: { nodes: { slug: string }[] } }).breeds.nodes.map((node) => node.slug);

  it("lists the breeds of an attribute value, a disease, a club and a group, with the values below where the tree has them", async () => {
    const data = await executeQuery(`{
      size(slug: "large") { breeds { nodes { slug } } }
      asia: country(slug: "asia-continent") { breeds { nodes { slug } } }
      asiaOnly: country(slug: "asia-continent") { breeds(includeDescendants: false) { nodes { slug } } }
      role(slug: "hunting") { breeds { nodes { slug } } }
      disease(slug: "patellar-luxation") { breeds { nodes { slug } } }
      kennelClub(slug: "fci") { breeds { nodes { slug } } groups { breeds { nodes { slug } } } }
    }`);
    expect(nodes(data.size)).toEqual(["akita", "norwegian-elkhound"]);
    expect(nodes(data.asia)).toEqual(["akita", "shiba-inu"]);
    expect(nodes(data.asiaOnly)).toEqual([]);
    expect(nodes(data.role)).toEqual(["akita", "norwegian-elkhound"]);
    expect(nodes(data.disease)).toEqual(["shiba-inu"]);
    const club = data.kennelClub as { groups: unknown[] };
    expect(nodes(club)).toEqual(["akita", "norwegian-elkhound", "shiba-inu"]);
    expect(nodes(club.groups[0])).toEqual(["norwegian-elkhound", "shiba-inu"]);
  });

  it("pages and orders them in the language of the root field", async () => {
    const data = await executeQuery(`{
      country(slug: "asia-continent", locale: JA) {
        breeds(first: 1, orderBy: { field: NAME, direction: ASC }) {
          nodes { name } pageInfo { hasNextPage } totalCount
        }
      }
    }`);
    expect(data.country).toEqual({
      breeds: { nodes: [{ name: "柴犬" }], pageInfo: { hasNextPage: true }, totalCount: 2 },
    });
  });
});

/** The fixture with 2,100 breeds and 150 countries under asia-continent, a breed in each. */
const grow = (data: SeedData) => {
  const countries = Array.from({ length: 150 }, (_, index) => `country-${index}`);
  for (const slug of countries) {
    data.attributes.countries.push({
      slug,
      parent: "asia-continent",
      countryKind: "country",
      translations: { en: { name: `Country ${slug}` }, ja: { name: `国${slug}`, reading: "クニ" } },
    });
  }
  const template = breedIn(data, "shiba-inu");
  for (let index = 0; index < 2100; index++) {
    data.breeds.push({
      ...template,
      slug: `breed-${index}`,
      formerSlugs: [],
      country: countries[index % 150] ?? "japan",
      translations: {
        en: { ...template.translations.en, name: `Breed ${index}` },
        ja: { ...template.translations.ja, name: `犬${index}`, reading: "イヌ" },
      } as SeedBreed["translations"],
    } as SeedBreed);
  }
};

const camelCase = (kind: string) =>
  kind.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase());

describe("statements a list sends", () => {
  const large = createTestDatabase({ change: grow });
  afterAll(() => large.close());

  const LIST_PAGE = `{
    breeds(first: 2000, locale: JA) {
      totalCount
      nodes { slug name reading indexHeading image { url alt } size { name } country { name } }
    }
  }`;

  const EVERY_FIELD = `{
    breeds(first: 2000, locale: JA) {
      edges {
        cursor
        node {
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
      }
    }
  }`;

  const EVERY_VALUE_WITH_BREEDS = `{
    ${ATTRIBUTE_KINDS.map(
      ({ kind }) =>
        `${camelCase(kind)}(locale: JA) { slug breeds(first: 5) { totalCount nodes { name size { slug } } } }`,
    ).join("\n")}
    diseases(locale: JA) { breeds(first: 5) { nodes { name } } }
    kennelClubs(locale: JA) {
      breeds(first: 5) { nodes { name } }
      groups { breeds(first: 5) { nodes { name } } }
    }
  }`;

  it.each([
    ["a page of 2,000 breeds with what a list shows", LIST_PAGE],
    ["a page of 2,000 breeds with every field", EVERY_FIELD],
    ["every value's first breeds", EVERY_VALUE_WITH_BREEDS],
  ])(
    "are as many for %s as for a handful, and bind at most 100 values each",
    async (_case, document) => {
      const few = await database.measureQuery(document);
      const many = await large.measureQuery(document);
      expect(many.queries).toBe(few.queries);
      expect(many.maxBoundValues).toBeLessThanOrEqual(100);
    },
  );

  it("returns 2,000 breeds when asked, and 100 by default", async () => {
    const { data } = await large.measureQuery(LIST_PAGE);
    expect((data.breeds as Connection).nodes).toHaveLength(2000);
    const page = await large.executeQuery(`{ breeds { nodes { slug } } }`);
    expect((page.breeds as Connection).nodes).toHaveLength(100);
  });

  it("filters by a continent with 150 countries below it", async () => {
    const { data, maxBoundValues } = await large.measureQuery(`{
      breeds(filter: { countries: ["asia-continent"] }, first: 0) { totalCount }
    }`);
    // Every grown breed, akita and shiba-inu.
    expect((data.breeds as Connection).totalCount).toBe(2102);
    expect(maxBoundValues).toBeLessThanOrEqual(100);
  });
});
