import { afterAll, describe, expect, it } from "vitest";
import type { SeedData } from "../../data/load";
import { CLUB_PAGE, FULL_BREED_LIST, WHOLE_BREED } from "../../http/__tests__/clientDocuments";
import { ATTRIBUTE_KINDS } from "../../registry/attributes";
import { LOCALES } from "../../registry/locales";
import { SNAPSHOT_STATEMENTS } from "../snapshot";
import { createTestDatabase } from "./testDatabase";

/** The fixture with hundreds more colors, diseases and breeds that use them. */
const grow = (data: SeedData) => {
  const colors = Array.from({ length: 150 }, (_, index) => `color-${index}`);
  for (const slug of colors) {
    data.attributes.colors.push({
      slug,
      hexCodes: ["#123456"],
      translations: { en: { name: `Color ${slug}` }, ja: { name: `色${slug}`, reading: "イロ" } },
    });
  }
  const diseases = Array.from({ length: 120 }, (_, index) => `disease-${index}`);
  for (const slug of diseases) {
    data.diseases.push({
      slug,
      translations: {
        en: { name: `Disease ${slug}` },
        ja: { name: `病気${slug}`, reading: "ビョウキ" },
      },
    });
  }
  const template = data.breeds.find((breed) => breed.slug === "shiba-inu");
  if (!template) throw new Error("The fixture has no shiba-inu");
  for (let index = 0; index < 300; index++) {
    data.breeds.push({
      ...template,
      slug: `breed-${index}`,
      formerSlugs: [],
      // Dates that do not follow the slugs, so that the two orders differ.
      updatedAt: `2027-01-${String((index % 28) + 1).padStart(2, "0")}`,
      recognitions: [],
      country: index % 2 === 0 ? "japan" : "akita-prefecture",
      colors: [colors[index % 150], colors[(index + 7) % 150], "black"].filter(
        (slug): slug is string => slug !== undefined,
      ),
      diseases: [diseases[index % 120], "patellar-luxation"].filter(
        (slug): slug is string => slug !== undefined,
      ),
    });
  }
};

const camelCase = (kind: string) =>
  kind.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase());

/** Every attribute list and the disease list, with the breeds and texts of every value. */
const EVERY_LIST = `{
  ${ATTRIBUTE_KINDS.map(
    ({ kind, isTree }) => `${camelCase(kind)}(locale: JA) {
      id slug name breedIds breedCount translatedLocales translations { name }
      ${isTree ? "parent { slug } children { breedIds } ancestors { slug }" : ""}
    }`,
  ).join("\n")}
  diseases(locale: JA) {
    id slug name breedIds breedCount translatedLocales translations { name } sources { url }
  }
}`;

const small = createTestDatabase();
const large = createTestDatabase({ change: grow });

afterAll(async () => {
  await small.close();
  await large.close();
});

/** The snapshot's statements, in one transaction: Prisma logs its COMMIT, not its BEGIN. */
const LOAD = [...SNAPSHOT_STATEMENTS, "COMMIT"];

/** Documents that between them touch every table, in both languages. */
const DOCUMENTS = {
  "every list with its breeds' ids": EVERY_LIST,
  "one breed with every field": WHOLE_BREED,
  "every breed on one page": FULL_BREED_LIST,
  "a kennel club's page": CLUB_PAGE,
  "a filtered, searched page": `{
    breeds(search: "a", filter: { countries: ["asia-continent"], colors: ["black"] }) {
      totalCount nodes { slug }
    }
  }`,
  "a breed by a former slug": `{ breed(slug: "akita-inu") { slug } }`,
  "the release": "{ meta { dataVersion } locales { code } }",
};

describe("statements a document sends", () => {
  it.each(Object.entries(DOCUMENTS))(
    "for %s: the load of the snapshot when the runtime has none, then none at all",
    async (_case, document) => {
      for (const database of [small, large]) {
        database.forgetSnapshot();
        const cold = await database.measureQuery(document, { slug: "shiba-inu" });
        expect(cold.sent).toEqual(LOAD);
        // Nothing is bound, so D1's limit of 100 bound values holds for any data.
        expect(cold.maxBoundValues).toBe(0);
        const warm = await database.measureQuery(document, { slug: "shiba-inu" });
        expect(warm.sent).toEqual([]);
      }
    },
  );

  it("loads the snapshot once for requests that start without one at the same time", async () => {
    large.forgetSnapshot();
    const start = large.statements.length;
    await Promise.all([large.executeQuery(EVERY_LIST), large.executeQuery(FULL_BREED_LIST)]);
    expect(large.statements.slice(start).map(({ sql }) => sql)).toEqual(LOAD);
  });
});

describe("views of the snapshot asked for together", () => {
  /** What each field of `document` answers when it is the only one, on a new snapshot. */
  const alone = async (fields: Record<string, string>) => {
    const answers: Record<string, unknown> = {};
    for (const [name, field] of Object.entries(fields)) {
      large.forgetSnapshot();
      answers[name] = (await large.executeQuery(`{ ${name}: ${field} }`))[name];
    }
    return answers;
  };

  const together = (fields: Record<string, string>) => {
    large.forgetSnapshot();
    return large.executeQuery(
      `{ ${Object.entries(fields)
        .map(([name, field]) => `${name}: ${field}`)
        .join(" ")} }`,
    );
  };

  it("answers each language's page in its own language and order, in one request", async () => {
    const fields = {
      en: "breeds(first: 5) { nodes { slug name } }",
      ja: "breeds(first: 5, locale: JA) { nodes { slug name } }",
    };
    const expected = await alone(fields);
    expect(expected.en).not.toEqual(expected.ja);
    expect(await together(fields)).toEqual(expected);
  });

  it.each([
    ["by name first", ["name", "updated", "newest"]],
    ["by update first", ["updated", "newest", "name"]],
  ])("answers a value's breeds in each order asked for in one request, %s", async (_, names) => {
    const orders: Record<string, string> = {
      name: "",
      updated: ", orderBy: { field: UPDATED_AT }",
      newest: ", orderBy: { field: UPDATED_AT, direction: DESC }",
    };
    const fields = Object.fromEntries(
      names.map((name) => [
        name,
        `color(slug: "black") { breeds(first: 5${orders[name]}) { nodes { slug } } }`,
      ]),
    );
    const expected = await alone(fields);
    // The orders answer differently, or the test could not tell them apart.
    expect(new Set(Object.values(expected).map((answer) => JSON.stringify(answer))).size).toBe(3);
    expect(await together(fields)).toEqual(expected);
  });
});

describe("the snapshot", () => {
  // Each language's views (the attribute, disease, club and group indexes and the breed list)
  // would answer the other language if they were kept under one key.
  const LANGUAGE_DOCUMENT = (locale: string) => `{
    color(slug: "black", locale: ${locale}) { name }
    disease(slug: "hip-dysplasia", locale: ${locale}) { name sources { publisher } }
    kennelClub(slug: "fci", locale: ${locale}) { name groups { name } }
    breeds(first: 2, locale: ${locale}) { nodes { slug } }
  }`;
  const ANSWERS = {
    EN: {
      color: { name: "Black" },
      disease: { name: "Hip Dysplasia", sources: [{ publisher: "Example Veterinary College" }] },
      kennelClub: {
        name: "Fédération Cynologique Internationale",
        groups: [{ name: "Group 5 - Spitz and primitive types" }],
      },
      breeds: { nodes: [{ slug: "affenpinscher" }, { slug: "akita" }] },
    },
    JA: {
      color: { name: "ブラック" },
      disease: { name: "股関節形成不全", sources: [{ publisher: "例の動物病院" }] },
      kennelClub: { name: "国際畜犬連盟", groups: [{ name: "グループ5：スピッツ・原始的な犬" }] },
      breeds: { nodes: [{ slug: "affenpinscher" }, { slug: "shiba-inu" }] },
    },
  };

  it.each([
    ["EN", "JA"],
    ["JA", "EN"],
  ] as const)("keeps each language's values apart, %s asked for first", async (first, second) => {
    small.forgetSnapshot();
    expect(await small.executeQuery(LANGUAGE_DOCUMENT(first))).toEqual(ANSWERS[first]);
    expect(await small.executeQuery(LANGUAGE_DOCUMENT(second))).toEqual(ANSWERS[second]);
    expect(await small.executeQuery(LANGUAGE_DOCUMENT(first))).toEqual(ANSWERS[first]);
  });

  it("hands out values no request can change for the next", async () => {
    const document = `{
      colors(locale: JA) { slug hexCodes }
      country(slug: "asia-continent") { children { slug } breedIds breeds { nodes { slug } } }
      kennelClubs { slug groups { slug children { slug } } }
      breeds { nodes { slug colors { slug } alternativeNames { name } images { url } } }
    }`;
    small.forgetSnapshot();
    const before = await small.executeQuery(document);
    // A snapshot no request has read yet, so that only its own freezing guards it.
    small.forgetSnapshot();
    const snapshot = await small.createContext().snapshot();
    // Whatever a resolver could do to what it was handed: overwrite every value, and reorder,
    // cut and empty every list and map the snapshot holds, then the same in both languages.
    const tamper = (value: unknown, seen: Set<unknown>) => {
      if (typeof value !== "object" || value === null || seen.has(value)) return;
      seen.add(value);
      const attempt = (change: () => void) => {
        try {
          change();
        } catch {
          // A frozen value refuses the change, which is what this test wants.
        }
      };
      if (Array.isArray(value)) {
        for (const item of value) tamper(item, seen);
        attempt(() => value.reverse());
        attempt(() => value.splice(0, 1));
      } else if (value instanceof Map) {
        for (const item of value.values()) tamper(item, seen);
        attempt(() => value.clear());
      } else {
        const record = value as Record<string, unknown>;
        for (const [key, item] of Object.entries(record)) {
          tamper(item, seen);
          if (typeof item === "string") attempt(() => (record[key] = `${item}-changed`));
          else if (typeof item === "number") attempt(() => (record[key] = item + 1));
          else if (typeof item === "boolean") attempt(() => (record[key] = !item));
        }
      }
    };
    const seen = new Set<unknown>();
    tamper(snapshot, seen);
    for (const { code } of LOCALES) {
      const reference = snapshot.reference(code);
      tamper(reference, seen);
      tamper(reference.breedList(), seen);
    }
    expect(await small.executeQuery(document)).toEqual(before);
  });
});
