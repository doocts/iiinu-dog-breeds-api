import { describe, expect, it } from "vitest";
import type { SourceBreed, SourceData } from "../../data/load";
import { createTestApi, REAL_DATA } from "./testApi";

/*
 * The fixture tree has four breeds. By name in English: affenpinscher, akita,
 * norwegian-elkhound, shiba-inu. In Japanese: affenpinscher (ア), shiba-inu (サ),
 * norwegian-elkhound (ナ), then akita, a fallback row under its Latin heading. By the date
 * Breed.updatedAt returns (the later of the breed's own and its text's): akita 2026-12-20,
 * affenpinscher and norwegian-elkhound 2026-12-21, shiba-inu 2026-12-22.
 */

const breedIn = (data: SourceData, slug: string): SourceBreed => {
  const breed = data.breeds.find((candidate) => candidate.slug === slug);
  if (!breed) throw new Error(`The fixture has no ${slug}`);
  return breed;
};

/** The Japanese text of affenpinscher reviewed, unlike its English one. */
const reviewJapanese = (data: SourceData) => {
  const affenpinscher = breedIn(data, "affenpinscher");
  const japanese = affenpinscher.translations.ja;
  if (japanese) affenpinscher.translations.ja = { ...japanese, isHumanReviewed: true };
};

const api = createTestApi({ change: reviewJapanese });
const { executeQuery, runQuery } = api;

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
  const withAidi = (data: SourceData) => {
    const template = breedIn(data, "affenpinscher");
    data.breeds.push({
      ...template,
      slug: "aidi",
      translations: { en: { ...template.translations.en, name: "Aidi", alternativeNames: [] } },
    } as SourceBreed);
  };
  const withoutAkita = (data: SourceData) => {
    withAidi(data);
    data.breeds = data.breeds.filter((breed) => breed.slug !== "akita");
  };

  const afterAkitaIn = async (change: (data: SourceData) => void) => {
    const { pageInfo } = await breeds("first: 2");
    const other = createTestApi({ change });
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
  const removing = (slug: string) => (data: SourceData) => {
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
        const other = createTestApi({ change: removing(removed) });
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

describe("order by size", () => {
  /*
   * Heights: affenpinscher 25 to 99 (its min counts), akita up to 35 (no min, so its max
   * counts), shiba-inu 35 to 41, norwegian-elkhound unknown. akita and shiba-inu tie at 35, and
   * their names order the other way round in Japanese. Weights: shiba-inu alone has one.
   */
  const sized = createTestApi({
    change: (data) => {
      breedIn(data, "affenpinscher").heightCm = { min: 25, max: 99 };
      breedIn(data, "akita").heightCm = { max: 35 };
    },
  });
  const slugsIn = async (args: string) => {
    const data = await sized.executeQuery(`{ breeds(${args}, first: 2000) { nodes { slug } } }`);
    return slugsOf(data.breeds as Connection);
  };

  it.each([
    ["ASC", "EN", ["affenpinscher", "akita", "shiba-inu", "norwegian-elkhound"]],
    ["ASC", "JA", ["affenpinscher", "shiba-inu", "akita", "norwegian-elkhound"]],
    ["DESC", "EN", ["shiba-inu", "akita", "affenpinscher", "norwegian-elkhound"]],
    ["DESC", "JA", ["akita", "shiba-inu", "affenpinscher", "norwegian-elkhound"]],
  ])(
    "orders by height %s in %s: the min when known, else the max, ties by the language's name order, unknown last",
    async (direction, locale, expected) => {
      expect(
        await slugsIn(`orderBy: { field: HEIGHT, direction: ${direction} }, locale: ${locale}`),
      ).toEqual(expected);
    },
  );

  it("orders by weight, keeping the breeds of unknown weight last either way and mirrored among themselves", async () => {
    expect(await slugsIn("orderBy: { field: WEIGHT }")).toEqual([
      "shiba-inu",
      "affenpinscher",
      "akita",
      "norwegian-elkhound",
    ]);
    expect(await slugsIn("orderBy: { field: WEIGHT, direction: DESC }")).toEqual([
      "shiba-inu",
      "norwegian-elkhound",
      "akita",
      "affenpinscher",
    ]);
  });

  const removing = (slug: string) => (data: SourceData) => {
    breedIn(data, "affenpinscher").heightCm = { min: 25, max: 99 };
    breedIn(data, "akita").heightCm = { max: 35 };
    data.breeds = data.breeds.filter((breed) => breed.slug !== slug);
  };

  it.each(
    ["ASC", "DESC"].flatMap((direction) => ["EN", "JA"].map((locale) => [direction, locale])),
  )(
    "keeps a cursor between the same breeds, %s in %s, when a breed is removed",
    async (direction, locale) => {
      const args = `locale: ${locale}, orderBy: { field: HEIGHT, direction: ${direction} }`;
      const data = await sized.executeQuery(`{ breeds(${args}) { ${CONNECTION} } }`);
      const { edges } = data.breeds as Connection;
      const order = edges.map((edge) => edge.node.slug);
      for (const removed of order) {
        const other = createTestApi({ change: removing(removed) });
        for (const [place, { cursor }] of edges.entries()) {
          const pages = await other.executeQuery(`{
            after: breeds(${args}, after: "${cursor}") { nodes { slug } }
            before: breeds(${args}, before: "${cursor}") { nodes { slug } }
          }`);
          const left = (slugs: string[]) => slugs.filter((slug) => slug !== removed);
          expect({
            removed,
            cursorOf: order[place],
            after: slugsOf(pages.after as Connection),
            before: slugsOf(pages.before as Connection),
          }).toEqual({
            removed,
            cursorOf: order[place],
            after: left(order.slice(place + 1)),
            before: left(order.slice(0, place)),
          });
        }
      }
    },
  );

  it("refuses a height cursor with the weight order or another language", async () => {
    const data = await sized.executeQuery(
      `{ breeds(orderBy: { field: HEIGHT }, first: 1) { pageInfo { endCursor } } }`,
    );
    const cursor = (data.breeds as Connection).pageInfo.endCursor;
    for (const args of [
      `orderBy: { field: WEIGHT }`,
      `orderBy: { field: HEIGHT, direction: DESC }`,
      `orderBy: { field: HEIGHT }, locale: JA`,
    ]) {
      const { errors } = await sized.runQuery(
        `{ breeds(${args}, after: "${cursor}") { totalCount } }`,
      );
      expect(errors?.map((error) => error.extensions.code)).toEqual(["BAD_USER_INPUT"]);
    }
  });
});

describe("offset", () => {
  it("skips that many breeds, then returns first, with cursors to go on from", async () => {
    const page = await breeds("first: 1, offset: 1");
    expect(slugsOf(page)).toEqual(["akita"]);
    expect(page.pageInfo).toMatchObject({ hasNextPage: true, hasPreviousPage: true });
    expect(page.totalCount).toBe(4);
    const next = await breeds(`first: 1, after: "${page.pageInfo.endCursor}"`);
    expect(slugsOf(next)).toEqual(["norwegian-elkhound"]);
    const previous = await breeds(`last: 5, before: "${page.pageInfo.startCursor}"`);
    expect(slugsOf(previous)).toEqual(["affenpinscher"]);
  });

  it.each([
    ["at the end", 4],
    ["past the end", 10],
  ])(
    "returns no breeds for an offset %s, with the count and a previous page",
    async (_case, offset) => {
      expect(await breeds(`first: 2, offset: ${offset}`)).toEqual({
        edges: [],
        nodes: [],
        pageInfo: { hasNextPage: false, hasPreviousPage: true, startCursor: null, endCursor: null },
        totalCount: 4,
      });
    },
  );

  it("has no previous page past the end of a list with no breeds", async () => {
    const page = await breeds(`filter: { sizes: ["huge"] }, first: 2, offset: 3`);
    expect(page.pageInfo).toMatchObject({ hasNextPage: false, hasPreviousPage: false });
  });

  it("tells two pages of different offsets apart in one request", async () => {
    const data = await executeQuery(`{
      one: breeds(first: 1, offset: 0) { nodes { slug } }
      three: breeds(first: 1, offset: 2) { nodes { slug } }
    }`);
    expect([slugsOf(data.one as Connection), slugsOf(data.three as Connection)]).toEqual([
      ["affenpinscher"],
      ["norwegian-elkhound"],
    ]);
  });

  it("pages a value's breeds too", async () => {
    const data = await executeQuery(
      `{ kennelClub(slug: "fci") { breeds(first: 1, offset: 2) { nodes { slug } totalCount } } }`,
    );
    expect(data.kennelClub).toEqual({ breeds: { nodes: [{ slug: "shiba-inu" }], totalCount: 3 } });
  });

  it.each([
    ["a negative offset", "first: 1, offset: -1"],
    ["an offset without first", "offset: 1"],
    ["an offset with last", "last: 1, offset: 1"],
    ["an offset with after", "first: 1, offset: 1, after: CURSOR"],
    ["an offset with before", "first: 1, offset: 1, before: CURSOR"],
  ])("rejects %s as bad input", async (_case, args) => {
    const { pageInfo } = await breeds("first: 1");
    const document = `{ breeds(${args.replace("CURSOR", `"${pageInfo.endCursor}"`)}) { totalCount } }`;
    const { errors } = await runQuery(document);
    expect(errors?.map((error) => [error.extensions.code, error.message])).toEqual([
      ["BAD_USER_INPUT", expect.stringContaining("offset")],
    ]);
  });
});

describe("the whole list of the data", () => {
  const real = createTestApi({ dataRoot: REAL_DATA });
  const PAGE = "nodes { slug } pageInfo { hasNextPage hasPreviousPage startCursor endCursor }";
  const page = async (args: string) => {
    const data = await real.executeQuery(`{ breeds(${args}) { ${PAGE} totalCount } }`);
    return data.breeds as Connection;
  };

  it.each(["ASC", "DESC"])(
    "pages by cursor through the height order %s, forward and backward, as one page lists it",
    async (direction) => {
      const orderBy = `orderBy: { field: HEIGHT, direction: ${direction} }, locale: JA`;
      const all = slugsOf(await page(`${orderBy}, first: 2000`));
      expect(all.length).toBeGreaterThan(1000);
      const forward: string[] = [];
      let after: string | null = null;
      for (;;) {
        const next: Connection = await page(
          `${orderBy}, first: 97${after ? `, after: "${after}"` : ""}`,
        );
        forward.push(...slugsOf(next));
        if (!next.pageInfo.hasNextPage) break;
        after = next.pageInfo.endCursor;
      }
      const backward: string[][] = [];
      let before: string | null = null;
      for (;;) {
        const previous: Connection = await page(
          `${orderBy}, last: 97${before ? `, before: "${before}"` : ""}`,
        );
        backward.unshift(slugsOf(previous));
        if (!previous.pageInfo.hasPreviousPage) break;
        before = previous.pageInfo.startCursor;
      }
      expect(forward).toEqual(all);
      expect(backward.flat()).toEqual(all);
    },
  );

  it.each([
    ["by name", "orderBy: { field: NAME }", 100],
    ["by name in Japanese, Z to A", "orderBy: { field: NAME, direction: DESC }, locale: JA", 333],
    ["by date, newest first", "orderBy: { field: UPDATED_AT, direction: DESC }", 250],
    ["by height", "orderBy: { field: HEIGHT }", 7],
    ["by weight, heaviest first", "orderBy: { field: WEIGHT, direction: DESC }, locale: JA", 64],
    ["filtered by size", `filter: { sizes: ["small"] }, orderBy: { field: HEIGHT }`, 30],
    ["searched", `search: "terrier", orderBy: { field: WEIGHT }`, 9],
    [
      "searched in another language and filtered",
      `search: "テリア", filter: { sizes: ["small"] }, orderBy: { field: HEIGHT }`,
      4,
    ],
  ])("lists by offset pages, %s, what one page lists", async (_case, args, size) => {
    const all = await page(`${args}, first: 2000`);
    expect(all.totalCount).toBeGreaterThan(size);
    const pages: string[] = [];
    for (let offset = 0; offset <= all.totalCount; offset += size)
      pages.push(...slugsOf(await page(`${args}, first: ${size}, offset: ${offset}`)));
    expect(pages).toEqual(slugsOf(all));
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
    ["the other names of another language", `"elghund"`, "JA", ["norwegian-elkhound"]],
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
    const withNames = (data: SourceData) => {
      const template = breedIn(data, "norwegian-elkhound");
      const { en, ja } = template.translations;
      if (!ja) throw new Error("The fixture's norwegian-elkhound has no Japanese text");
      data.breeds.push(
        {
          ...template,
          slug: "kromfohrlander",
          formerSlugs: [],
          translations: { en: { ...en, name: "Kromfohrländer", alternativeNames: [] } },
        } as SourceBreed,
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
        } as SourceBreed,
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
            }) as SourceBreed,
        ),
      );
    };
    const named = createTestApi({ change: withNames });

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

  describe("in every language", () => {
    /** affenpinscher has a Japanese other name with シバ in it; akita an English other name. */
    const crossed = createTestApi({
      change: (data) => {
        const affenpinscher = breedIn(data, "affenpinscher").translations.ja;
        if (affenpinscher) affenpinscher.alternativeNames = ["シバモドキ"];
        const akita = breedIn(data, "akita").translations.en;
        if (akita) akita.alternativeNames = ["Akita Inu"];
      },
    });
    const found = async (term: string, locale: string, on = crossed) => {
      const data = await on.executeQuery(
        `{ breeds(search: ${JSON.stringify(term)}, locale: ${locale}) { totalCount nodes { slug name isFallback } } }`,
      );
      return data.breeds as { totalCount: number; nodes: { slug: string; name: string }[] };
    };

    it("finds a breed by its Japanese reading or other name on English results, named in English", async () => {
      for (const term of ["しば", "しばけん", "ｼﾊﾞｲﾇ"])
        expect({ term, ...(await found(term, "EN", api)) }).toEqual({
          term,
          totalCount: 1,
          nodes: [{ slug: "shiba-inu", name: "Shiba Inu", isFallback: false }],
        });
    });

    it("finds a breed by its English other name on Japanese results, named in Japanese", async () => {
      expect((await found("norsk", "JA")).nodes).toEqual([
        { slug: "norwegian-elkhound", name: "ノルウェジアン・エルクハウンド", isFallback: false },
      ]);
    });

    it("finds a breed whose text in the language asked for is the English fallback by its English other name", async () => {
      expect((await found("akita inu", "JA")).nodes).toEqual([
        { slug: "akita", name: "Akita", isFallback: true },
      ]);
    });

    it("returns each breed once when the term matches several of its names and another breed's", async () => {
      for (const locale of ["EN", "JA"]) {
        const result = await found("シバ", locale);
        expect({
          locale,
          slugs: result.nodes.map((node) => node.slug),
          total: result.totalCount,
        }).toEqual({
          locale,
          slugs: ["affenpinscher", "shiba-inu"],
          total: 2,
        });
      }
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
const grow = (data: SourceData) => {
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
      } as SourceBreed["translations"],
    } as SourceBreed);
  }
};

describe("connections in one request", () => {
  it("works out each distinct connection once, however many fields ask for it", async () => {
    // The request's connections, counting each one worked out.
    let workedOut = 0;
    const context = api.createContext();
    const connections = context.connections;
    const set = connections.set.bind(connections);
    connections.set = (key, value) => {
      workedOut += 1;
      return set(key, value);
    };
    const { data, errors } = await api.runQuery(
      `{
        a: colors { breeds(first: 0) { totalCount } }
        b: colors { breeds(first: 0) { totalCount } }
        c: colors { breeds(first: 1) { totalCount } }
      }`,
      undefined,
      context,
    );
    expect(errors).toBeUndefined();
    const colors = (data as { a: unknown[] }).a.length;
    expect(data?.b).toEqual(data?.a);
    // Each color's page of none, shared by a and b, and its page of one.
    expect(workedOut).toBe(2 * colors);
  });
});

describe("a list of thousands of breeds", () => {
  const large = createTestApi({ change: grow });

  const LIST_PAGE = `{
    breeds(first: 2000, locale: JA) {
      totalCount
      nodes { slug name reading indexHeading image { url alt } size { name } country { name } }
    }
  }`;

  it("returns 2,000 breeds when asked, and 100 by default", async () => {
    const data = await large.executeQuery(LIST_PAGE);
    expect((data.breeds as Connection).nodes).toHaveLength(2000);
    const page = await large.executeQuery(`{ breeds { nodes { slug } } }`);
    expect((page.breeds as Connection).nodes).toHaveLength(100);
  });

  it("filters by a continent with 150 countries below it", async () => {
    const data = await large.executeQuery(`{
      breeds(filter: { countries: ["asia-continent"] }, first: 0) { totalCount }
    }`);
    // Every grown breed, akita and shiba-inu.
    expect((data.breeds as Connection).totalCount).toBe(2102);
  });
});
