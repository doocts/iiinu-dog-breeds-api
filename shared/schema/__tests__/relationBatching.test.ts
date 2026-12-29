import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { executeQuery } from "./executeQuery";
import { createTestDatabase, type TestDatabase } from "./testDatabase";

const SIZES = ["small", "medium", "large"];
const COLORS = ["black", "white"];

const databases: TestDatabase[] = [];
afterAll(() => Promise.all(databases.map((database) => database.close())));

/** A database of `count` breeds spread over the sizes and colors above, each with an alias. */
const databaseOf = async (count: number): Promise<TestDatabase> => {
  const database = createTestDatabase();
  databases.push(database);
  const { prisma } = database;
  await prisma.size.createMany({
    data: SIZES.map((slug, index) => ({ id: index + 1, slug, nameEn: slug, nameJa: `${slug}犬` })),
  });
  await prisma.color.createMany({
    data: COLORS.map((slug, index) => ({ id: index + 1, slug, nameEn: slug, nameJa: `${slug}色` })),
  });
  const ids = Array.from({ length: count }, (_, index) => index + 1);
  await prisma.breed.createMany({
    data: ids.map((id) => ({
      id,
      slug: `breed-${id}`,
      nameEn: `Breed ${id}`,
      nameJa: `犬${id}`,
      sizeSlug: SIZES[(id - 1) % SIZES.length] ?? null,
    })),
  });
  await prisma.breedAlias.createMany({
    data: ids.map((id) => ({ nameEn: `Alias ${id}`, breedSlug: `breed-${id}` })),
  });
  for (const [index, slug] of COLORS.entries()) {
    await prisma.color.update({
      where: { slug },
      data: {
        breeds: {
          connect: ids.filter((id) => (id - 1) % COLORS.length === index).map((id) => ({ id })),
        },
      },
    });
  }
  await database.fillTranslations();
  return database;
};

// Seven breeds are read by slug and sixty by language (see translation.ts); both must take the
// same number of queries. A client's first query takes seconds, so both are built once.
let small: TestDatabase;
let large: TestDatabase;
beforeAll(async () => {
  [small, large] = await Promise.all([databaseOf(7), databaseOf(60)]);
}, 30_000);

/** Runs `source` on the databases of 7 and 60 breeds; returns the data and query counts. */
const runOnSmallAndLarge = async (source: string) => {
  const smallBefore = small.statements.length;
  await executeQuery(small.prisma, source);
  const largeBefore = large.statements.length;
  const largeData = await executeQuery(large.prisma, source);
  return {
    largeData,
    smallQueries: small.statements.length - smallBefore,
    largeQueries: large.statements.length - largeBefore,
  };
};

type Connection = { totalCount: number };

describe("nested breed lists in one request", () => {
  it("loads the breeds of each breed's size, and their names, without one query per breed", async () => {
    const source =
      '{ breeds(locale: "ja") { slug size { slug breeds { totalCount edges { node { name } } } } } }';
    const { largeData, smallQueries, largeQueries } = await runOnSmallAndLarge(source);
    const breeds = largeData.breeds as Array<{
      size: { breeds: Connection & { edges: Array<{ node: { name: string } }> } };
    }>;
    expect(breeds).toHaveLength(60);
    for (const breed of breeds) expect(breed.size.breeds.totalCount).toBe(20);
    expect(breeds[0]?.size.breeds.edges[0]?.node.name).toBe("犬1");
    expect(largeQueries).toBe(smallQueries);
  });

  it("loads the breeds of each breed's colors without one query per breed", async () => {
    const source = "{ breeds { slug colors { edges { node { name breeds { totalCount } } } } } }";
    const { largeData, smallQueries, largeQueries } = await runOnSmallAndLarge(source);
    const breeds = largeData.breeds as Array<{
      colors: { edges: Array<{ node: { breeds: Connection } }> };
    }>;
    for (const breed of breeds) expect(breed.colors.edges[0]?.node.breeds.totalCount).toBe(30);
    expect(largeQueries).toBe(smallQueries);
  });

  it("loads the colors and ids of every breed listed under a size with a few queries", async () => {
    const source =
      "{ breeds { size { breeds { edges { node { colors { totalCount } } } } breedIds } } }";
    const { largeData, smallQueries, largeQueries } = await runOnSmallAndLarge(source);
    const breeds = largeData.breeds as Array<{
      size: { breeds: { edges: Array<{ node: { colors: Connection } }> }; breedIds: number[] };
    }>;
    expect(breeds[0]?.size.breedIds).toHaveLength(20);
    for (const { node } of breeds[0]?.size.breeds.edges ?? [])
      expect(node.colors.totalCount).toBe(1);
    expect(largeQueries).toBe(smallQueries);
  });

  it("loads the translations and alias names of every breed without one query per breed", async () => {
    const source = "{ breeds { translations { name } aliases { name } } }";
    const { smallQueries, largeQueries } = await runOnSmallAndLarge(source);
    expect(largeQueries).toBe(smallQueries);
  });
});

describe("breeds of a size loaded in one batch", () => {
  it("gives each size only its own breeds when the sizes hold different numbers", async () => {
    // Seven breeds over three sizes: small holds three, medium and large two each.
    const data = await executeQuery(
      small.prisma,
      "{ breeds { size { slug breeds { edges { node { slug } } } } } }",
    );
    const breeds = data.breeds as Array<{
      size: { slug: string; breeds: { edges: Array<{ node: { slug: string } }> } };
    }>;
    const breedsBySize = Object.fromEntries(
      breeds.map(({ size }) => [size.slug, size.breeds.edges.map(({ node }) => node.slug)]),
    );
    expect(breedsBySize).toEqual({
      small: ["breed-1", "breed-4", "breed-7"],
      medium: ["breed-2", "breed-5"],
      large: ["breed-3", "breed-6"],
    });
  });
});
