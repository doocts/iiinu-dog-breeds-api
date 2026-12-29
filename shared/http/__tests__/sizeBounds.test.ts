/**
 * What only the data in `data/` shows: that the size bounds the cost estimate counts with hold
 * for it, and how the largest legitimate and the abusive documents fare against both limits.
 */
import { envelop, useEngine, useExtendContext, useSchema, useValidationRule } from "@envelop/core";
import { makeExecutableSchema } from "@graphql-tools/schema";
import depthLimit from "graphql-depth-limit";
import { DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver } from "graphql-scalars";
import { createRequire } from "module";
import { afterAll, describe, expect, it } from "vitest";
import { ATTRIBUTE_KINDS, BREED_FIELDS } from "../../registry/attributes";
import { createTestDatabase, REAL_DATA } from "../../schema/__tests__/testDatabase";
import { createResolvers } from "../../schema/resolvers";
import { createTypeDefs } from "../../schema/typeDefs";
import { GRAPHQL_DEPTH_LIMIT } from "../graphqlServer";
import {
  BREED_LIST_BOUNDS,
  estimateCost,
  GRAPHQL_MAX_COST,
  listBound,
  OPERATION_LIMIT_ERROR_CODE,
  SIZE_BOUNDS,
  useOperationLimits,
  VALUE_BOUNDS,
  type ValueBound,
} from "../operationLimits";
import { EXECUTION_DEADLINE_MS, MAX_RESPONSE_BYTES, useResponseBudget } from "../responseBudget";
import { ABUSIVE_DOCUMENTS } from "./abusiveDocuments";
import {
  CLUB_PAGE,
  EVERY_BREED_FACETS,
  EVERY_FIELD_OF_100_BREEDS,
  EVERY_LIST,
  FULL_BREED_LIST,
  SITEMAP,
  WHOLE_BREED,
} from "./clientDocuments";

const graphql = createRequire(__filename)("graphql") as typeof import("graphql");
const schema = makeExecutableSchema({
  typeDefs: createTypeDefs(),
  resolvers: createResolvers({ DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver }),
});

const database = createTestDatabase({ dataRoot: REAL_DATA });
afterAll(() => database.close());

const camelCase = (kind: string) =>
  kind.replace(/-(.)/g, (_, letter: string) => letter.toUpperCase());

type Counted = { breedCount: number; children?: Counted[] };

/** What a list of values holds, as its bound counts it. */
const measured = (values: readonly Counted[]): ValueBound => ({
  values: values.length,
  breedsPerValue: Math.max(0, ...values.map(({ breedCount }) => breedCount)),
  links: values.reduce((sum, { breedCount }) => sum + breedCount, 0),
});

const withinBound = (actual: ValueBound, bound: ValueBound) =>
  actual.values <= bound.values &&
  actual.breedsPerValue <= bound.breedsPerValue &&
  actual.links <= bound.links;

describe("the size bounds", () => {
  it("cover what every list of values in the data holds", async () => {
    const lists = await database.executeQuery(`{
      ${ATTRIBUTE_KINDS.map(({ kind }) => `${camelCase(kind)} { breedCount }`).join(" ")}
      diseases { breedCount }
      kennelClubs {
        breedCount
        groups { breedCount children { breedCount children { breedCount children { breedCount } } } }
      }
    }`);
    const groups: Counted[] = [];
    const walk = (group: Counted) => {
      groups.push(group);
      group.children?.forEach(walk);
    };
    for (const club of lists.kennelClubs as { groups: Counted[] }[]) club.groups.forEach(walk);
    const actual = {
      ...Object.fromEntries(
        ATTRIBUTE_KINDS.map(({ kind }) => [kind, measured(lists[camelCase(kind)] as Counted[])]),
      ),
      diseases: measured(lists.diseases as Counted[]),
      "kennel-clubs": measured(lists.kennelClubs as Counted[]),
      "kennel-club-groups": measured(groups),
    };
    // On failure, the data holds what `actual` says: raise the bound to about a quarter above it.
    for (const [list, size] of Object.entries(actual))
      expect({
        list,
        size,
        within: withinBound(size, VALUE_BOUNDS[list as keyof typeof VALUE_BOUNDS]),
      }).toEqual({
        list,
        size,
        within: true,
      });
  });

  it("cover what every breed holds", async () => {
    const manyFields = [
      ...BREED_FIELDS.filter(({ cardinality }) => cardinality === "many").map(({ field }) => field),
      "diseases",
    ];
    const { breeds, colors, diseases, countries, roles, kennelClubs } =
      await database.executeQuery(`{
      breeds(first: 2000) {
        totalCount
        nodes {
          ${manyFields.map((field) => `${field} { slug }`).join(" ")}
          alternativeNames { name } recognitions { status } images { url }
        }
      }
      colors { hexCodes }
      diseases { sources { url } }
      countries { children { slug } ancestors { slug } }
      roles { children { slug } ancestors { slug } }
      kennelClubs { groups { children { slug } } }
    }`);
    const { totalCount, nodes } = breeds as {
      totalCount: number;
      nodes: Record<string, unknown[]>[];
    };
    expect(totalCount).toBeLessThanOrEqual(SIZE_BOUNDS.breeds);
    for (const [field, bound] of Object.entries(BREED_LIST_BOUNDS)) {
      const lengths = nodes.map((node) => node[field]?.length ?? 0);
      const size = { perBreed: Math.max(...lengths), links: lengths.reduce((a, b) => a + b, 0) };
      expect({
        field,
        size,
        within: size.perBreed <= bound.perBreed && size.links <= bound.links,
      }).toEqual({ field, size, within: true });
    }
    const longest = (lists: unknown, key: string) =>
      Math.max(...(lists as Record<string, unknown[]>[]).map((item) => item[key]?.length ?? 0));
    expect(Math.max(...nodes.map((node) => node.images?.length ?? 0))).toBeLessThanOrEqual(
      SIZE_BOUNDS.imagesPerBreed,
    );
    expect(longest(colors, "hexCodes")).toBeLessThanOrEqual(SIZE_BOUNDS.hexCodes);
    expect(longest(diseases, "sources")).toBeLessThanOrEqual(SIZE_BOUNDS.sources);
    for (const tree of [countries, roles]) {
      expect(longest(tree, "children")).toBeLessThanOrEqual(SIZE_BOUNDS.children);
      expect(longest(tree, "ancestors")).toBeLessThanOrEqual(SIZE_BOUNDS.ancestors);
    }
    const clubs = kennelClubs as { groups: { children: unknown[] }[] }[];
    expect(longest(clubs, "groups")).toBeLessThanOrEqual(SIZE_BOUNDS.children);
    expect(
      longest(
        clubs.flatMap(({ groups }) => groups),
        "children",
      ),
    ).toBeLessThanOrEqual(SIZE_BOUNDS.children);
  });

  it("bound every list field of the schema", () => {
    const unbounded: string[] = [];
    for (const type of Object.values(schema.getTypeMap())) {
      if (type.name.startsWith("__") || !(type instanceof graphql.GraphQLObjectType)) continue;
      for (const field of Object.values(type.getFields())) {
        const typeText = String(field.type);
        const isConnection = field.args.some(({ name }) => name === "first");
        if (!isConnection && !typeText.startsWith("[")) continue;
        if (type.name.endsWith("Connection")) continue;
        const itemType = isConnection ? "Breed" : typeText.replace(/[[\]!]/g, "");
        if (!listBound(type.name, field.name, itemType))
          unbounded.push(`${type.name}.${field.name}`);
      }
    }
    expect(unbounded).toEqual([]);
  });
});

const getEnveloped = envelop({
  plugins: [
    useEngine(graphql),
    useSchema(schema),
    useExtendContext(() => database.createContext()),
    useOperationLimits(graphql.GraphQLError),
    useResponseBudget(graphql.GraphQLError),
    useValidationRule(depthLimit(GRAPHQL_DEPTH_LIMIT)),
  ],
});

type Result = { data?: unknown; errors?: { extensions?: Record<string, unknown> }[] };

/** Runs a document on the data as Yoga does, and returns its result as the client gets it. */
const run = async (source: string): Promise<{ result: Result; bytes: number; cost: number }> => {
  const { parse, validate, contextFactory, execute, schema: enveloped } = getEnveloped();
  const document = parse(source);
  const invalid: readonly import("graphql").GraphQLError[] = validate(enveloped, document);
  if (invalid.length > 0) {
    const errors = invalid.map((error) => error.toJSON());
    return { result: { errors }, bytes: JSON.stringify({ errors }).length, cost: 0 };
  }
  const result = await execute({
    schema: enveloped,
    document,
    variableValues: { slug: "shiba-inu" },
    contextValue: await contextFactory(),
  });
  const body = JSON.stringify(result);
  return {
    result: result as Result,
    bytes: new TextEncoder().encode(body).length,
    cost: estimateCost({ schema, document, variableValues: { slug: "shiba-inu" } }),
  };
};

const LEGITIMATE_DOCUMENTS = {
  "one breed with every field": WHOLE_BREED,
  "every breed on one page": FULL_BREED_LIST,
  "every list with its breed ids": EVERY_LIST,
  "a kennel club's page with every breed of each group": CLUB_PAGE,
  "every breed with the slugs of its values and its other names": EVERY_BREED_FACETS,
  "a page of 100 breeds with every field": EVERY_FIELD_OF_100_BREEDS,
  "a sitemap of every breed": SITEMAP,
};

describe("the limits on the data", () => {
  it.each(Object.entries(LEGITIMATE_DOCUMENTS))(
    "answer %s, with room for half as much again in cost and as much again in bytes",
    async (_, source) => {
      const { result, bytes, cost } = await run(source);
      expect(result.errors).toBeUndefined();
      expect(cost * 1.5).toBeLessThan(GRAPHQL_MAX_COST);
      expect(bytes * 2).toBeLessThan(MAX_RESPONSE_BYTES);
    },
  );

  it.each(Object.entries(ABUSIVE_DOCUMENTS))(
    "reject %s, by the limits on a document or by its size, with one error",
    async (_, source) => {
      const { result, bytes } = await run(source);
      expect(result.data).toBeUndefined();
      expect(result.errors).toHaveLength(1);
      expect(result.errors?.[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
      expect(bytes).toBeLessThan(1_000);
    },
  );

  it.each([
    "the texts of every breed of every color, in two languages",
    // __typename is graphql's own field, not one of the schema's, and still weighs its bytes.
    "the type name of the breeds of each color of every breed, under two long aliases",
  ])(
    "stops %s, which the cost estimate admits, once its response passes the budget",
    async (name) => {
      const { result, cost } = await run(ABUSIVE_DOCUMENTS[name] ?? "");
      expect(cost).toBeLessThan(GRAPHQL_MAX_COST);
      expect(result.errors?.[0]?.extensions).toMatchObject({ limit: MAX_RESPONSE_BYTES });
    },
  );
});

describe("the execution deadline", () => {
  /** Runs `source` with a clock that moves on by `step` milliseconds each time it is read. */
  const runWithClock = async (source: string, step: number) => {
    let time = 0;
    const {
      parse,
      validate,
      contextFactory,
      execute,
      schema: enveloped,
    } = envelop({
      plugins: [
        useEngine(graphql),
        useSchema(schema),
        useExtendContext(() => database.createContext()),
        useResponseBudget(graphql.GraphQLError, { now: () => (time += step) }),
      ],
    })();
    const document = parse(source);
    expect(validate(enveloped, document)).toEqual([]);
    return (await execute({
      schema: enveloped,
      document,
      contextValue: await contextFactory(),
    })) as {
      data?: unknown;
      errors?: { message: string; extensions?: Record<string, unknown> }[];
    };
  };

  const PAGE = "{ breeds(first: 50) { nodes { slug name size { name } } } }";

  it("stops a document still running when the deadline passes, with one error", async () => {
    const result = await runWithClock(PAGE, EXECUTION_DEADLINE_MS / 20);
    expect(result.data).toBeUndefined();
    expect(result.errors).toHaveLength(1);
    expect(result.errors?.[0]?.extensions).toMatchObject({
      code: OPERATION_LIMIT_ERROR_CODE,
      timeLimitMs: EXECUTION_DEADLINE_MS,
    });
  });

  it("answers a document that ends before the deadline", async () => {
    // 50 breeds of four fields each, a millisecond for each field.
    const result = await runWithClock(PAGE, 1);
    expect(result.errors).toBeUndefined();
    expect((result.data as { breeds: { nodes: unknown[] } }).breeds.nodes).toHaveLength(50);
  });
});
