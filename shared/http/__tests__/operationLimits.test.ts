import { envelop, useEngine, useExtendContext, useSchema, useValidationRule } from "@envelop/core";
import { makeExecutableSchema } from "@graphql-tools/schema";
import { readdirSync, readFileSync } from "fs";
import depthLimit from "graphql-depth-limit";
import { DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver } from "graphql-scalars";
import { createRequire } from "module";
import { join } from "path";
import { afterAll, describe, expect, it } from "vitest";
import { createTestDatabase } from "../../schema/__tests__/testDatabase";
import { createResolvers } from "../../schema/resolvers";
import { createTypeDefs } from "../../schema/typeDefs";
import { GRAPHQL_DEPTH_LIMIT } from "../graphqlServer";
import {
  estimateCost,
  GRAPHQL_MAX_COST,
  GRAPHQL_MAX_FIELDS,
  measureDocument,
  OPERATION_LIMIT_ERROR_CODE,
  useOperationLimits,
} from "../operationLimits";
import {
  BREED_IDS_OF_EVERY_VALUE,
  CLUB_PAGE,
  EVERY_BREED_FACETS,
  EVERY_LIST,
  FULL_BREED_LIST,
  WHOLE_BREED,
} from "./clientDocuments";

// Use the CommonJS graphql instance @graphql-tools built the schema with.
const graphql = createRequire(__filename)("graphql") as typeof import("graphql");
const schema = makeExecutableSchema({
  typeDefs: createTypeDefs(),
  resolvers: createResolvers({ DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver }),
});

const database = createTestDatabase();
afterAll(() => database.close());

const getEnveloped = envelop({
  plugins: [
    useEngine(graphql),
    useSchema(schema),
    useExtendContext(() => database.createContext()),
    useOperationLimits(graphql.GraphQLError),
    useValidationRule(depthLimit(GRAPHQL_DEPTH_LIMIT)),
  ],
});

/** Parses and validates like Yoga does; returns the errors. */
const check = (source: string): readonly { message: string; extensions?: unknown }[] => {
  const { parse, validate } = getEnveloped();
  try {
    return validate(schema, parse(source));
  } catch (error) {
    return [error as { message: string }];
  }
};

type RunResult = {
  errors?: readonly { message: string; extensions?: Record<string, unknown> }[];
  data?: unknown;
};

/** Parses, validates and runs a document on the fixture database as Yoga does. */
const run = async (source: string, variables?: Record<string, unknown>): Promise<RunResult> => {
  const { parse, validate, contextFactory, execute } = getEnveloped();
  let document: ReturnType<typeof parse>;
  try {
    document = parse(source);
  } catch (error) {
    return { errors: [error as { message: string }] };
  }
  const errors = validate(schema, document);
  if (errors.length > 0) return { errors };
  return (await execute({
    schema,
    document,
    variableValues: variables ?? null,
    contextValue: await contextFactory(),
  })) as RunResult;
};

const costOf = (source: string, variables?: Record<string, unknown>) =>
  estimateCost({ schema, document: graphql.parse(source), variableValues: variables });

/** The graphql blocks of the README and docs/, each a document a client could send. */
const docExamples = (): string[] => {
  const root = join(__dirname, "../../..");
  const files = [
    join(root, "README.md"),
    ...readdirSync(join(root, "docs"))
      .filter((name) => name.endsWith(".md"))
      .map((name) => join(root, "docs", name)),
  ];
  const markdown = files.map((file) => readFileSync(file, "utf8")).join("\n");
  // Every graphql block is a document to send: one that does not parse fails the test
  // rather than being skipped, so a typo in an example cannot hide.
  return [...markdown.matchAll(/```graphql\n([\s\S]*?)```/g)].map((m) => m[1] ?? "");
};

/** Distinct (unknown) field names, so only the total field count can trip a limit. */
const distinctFields = (count: number) =>
  Array.from({ length: count }, (_, i) => `field${i}`).join(" ");

describe("useOperationLimits", () => {
  it("stops parsing a document that repeats a field 1000 times at the token limit", () => {
    const errors = check(`{ ${"breeds { id } ".repeat(1000)}}`);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/tokens/);
  });

  it("rejects 200 aliases before the built-in rules run", () => {
    const aliases = Array.from({ length: 200 }, (_, i) => `a${i}: breeds { id }`);
    // The built-in rules would add an error of their own for the unknown field.
    const errors = check(`{ unknownField ${aliases.join(" ")} }`);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/aliases/);
    expect(errors[0]?.extensions).toMatchObject({
      code: OPERATION_LIMIT_ERROR_CODE,
    });
  });

  it("adds up the aliases of nested selections and fragments", () => {
    const aliases = (prefix: string, count: number) =>
      Array.from({ length: count }, (_, i) => `${prefix}${i}: id`).join(" ");
    const errors = check(
      `{ breeds { ${aliases("nested", 11)} ...F } } fragment F on Breed { ${aliases("inFragment", 10)} }`,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/21 aliases/);
  });

  it("counts fragment fields once per spread", () => {
    const fragment = "fragment F on Breed { id slug name nameEn nameJa }";
    const spreads = "...F ".repeat(150);
    const doc = graphql.parse(`{ breeds { ${spreads} } } ${fragment}`);
    expect(measureDocument(doc)).toMatchObject({ fields: 751, aliases: 0 });
    const errors = check(`{ breeds { ${spreads} } } ${fragment}`);
    expect(errors[0]?.message).toMatch(/fields/);
  });

  it("measures nested fragment spreads in linear time", () => {
    // Each level doubles the expanded size; without memoisation the walk would never end.
    const levels = Array.from(
      { length: 40 },
      (_, i) => `fragment L${i} on Breed { ...L${i + 1} ...L${i + 1} }`,
    );
    const doc = graphql.parse(
      `{ breeds { ...L0 } } ${levels.join(" ")} fragment L40 on Breed { id }`,
    );
    expect(measureDocument(doc).fields).toBe(1 + 2 ** 40);
    expect(check(graphql.print(doc))[0]?.message).toMatch(/fields/);
  });

  it("rejects cyclic fragments before the depth rule recurses into them", () => {
    const errors = check(
      "{ breeds { ...A } } fragment A on Breed { id ...B } fragment B on Breed { ...A }",
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toMatch(/spreads itself/);
  });

  it("counts the fields of a fragment that no operation spreads", () => {
    const errors = check(
      `{ __typename } fragment F on Breed { ${distinctFields(GRAPHQL_MAX_FIELDS + 1)} }`,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
  });

  it("rejects a second fragment with the same name before it can hide an oversized one", () => {
    const errors = check(
      `{ breed(slug: "x") { ...F } } fragment F on Breed { ${distinctFields(GRAPHQL_MAX_FIELDS + 1)} } fragment F on Breed { id }`,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
  });

  it("rejects one response name repeated 220 times in a selection set within the field limit", () => {
    const errors = check(`{ ${'breed(slug: "x") { id } '.repeat(220)}}`);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
  });

  it("counts a response name across the fragments merged into one selection set", () => {
    const fragment = (name: string) => `fragment ${name} on Breed { ${"slug ".repeat(11)}}`;
    const errors = check(
      `{ breed(slug: "x") { ...A ... on Breed { ...B } } } ${fragment("A")} ${fragment("B")}`,
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
  });

  it("rejects a response name longer than 64 characters, as an alias or as a field name", () => {
    for (const source of [
      `{ breeds { nodes { ${"a".repeat(65)}: __typename } } }`,
      `{ breeds { nodes { ${"a".repeat(65)} } } }`,
    ]) {
      const errors = check(source);
      expect(errors).toHaveLength(1);
      expect(errors[0]?.message).toMatch(/64 characters/);
      expect(errors[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
    }
    expect(check(`{ breeds { nodes { ${"a".repeat(64)}: __typename } } }`)).toEqual([]);
  });

  it("rejects a second introspection of the schema, aliased or in a fragment", () => {
    for (const source of [
      "{ a: __schema { queryType { name } } b: __schema { queryType { name } } }",
      "{ __schema { queryType { name } } ...F } fragment F on Query { b: __schema { types { name } } }",
    ]) {
      const errors = check(source);
      expect(errors).toHaveLength(1);
      expect(errors[0]?.message).toMatch(/__schema/);
      expect(errors[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
    }
  });

  it("admits the full introspection query", () => {
    const query = graphql.getIntrospectionQuery({
      descriptions: true,
      specifiedByUrl: true,
      directiveIsRepeatable: true,
      schemaDescription: true,
      inputValueDeprecation: true,
    });
    expect(check(query)).toEqual([]);
  });

  it("admits and runs every query example in the README and docs/", async () => {
    const examples = docExamples();
    expect(examples.length).toBeGreaterThanOrEqual(20);
    for (const source of examples) {
      const { errors } = await run(source);
      expect({ source, errors }).toEqual({ source, errors: undefined });
    }
  });
});

const LARGEST_DOCUMENTS = {
  "one breed with every field": WHOLE_BREED,
  "every breed on one page": FULL_BREED_LIST,
  "every list with its breed ids": EVERY_LIST,
  "a kennel club's page with every breed of each group": CLUB_PAGE,
  "every breed with the slugs of its values and its other names": EVERY_BREED_FACETS,
};

/** The body of a document's only operation, to put several in one document. */
const bodyOf = (source: string) => source.slice(source.indexOf("{") + 1, source.lastIndexOf("}"));

/** `count` aliases of one root field. */
const aliased = (count: number, field: string) =>
  `{ ${Array.from({ length: count }, (_, index) => `a${index}: ${field}`).join(" ")} }`;

describe("the cost limit", () => {
  it.each(Object.entries(LARGEST_DOCUMENTS))(
    "admits and answers %s, with room for half as much again",
    async (_, source) => {
      const { errors } = await run(source, { slug: "shiba-inu" });
      expect(errors).toBeUndefined();
      expect(costOf(source, { slug: "shiba-inu" }) * 1.5).toBeLessThan(GRAPHQL_MAX_COST);
      // Each attribute kind adds about ten fields: raise GRAPHQL_MAX_FIELDS with the registry.
      expect(
        measureDocument(graphql.parse(source)).fields * 2,
        "the field limit leaves less than twice the document: raise GRAPHQL_MAX_FIELDS",
      ).toBeLessThan(GRAPHQL_MAX_FIELDS);
    },
  );

  it("admits the page of every breed and every list in one document", async () => {
    const source = `{ ${bodyOf(FULL_BREED_LIST)} ${bodyOf(EVERY_LIST)} }`;
    expect(await run(source)).not.toHaveProperty("errors");
    expect(costOf(source) * 1.5).toBeLessThan(GRAPHQL_MAX_COST);
  });

  it("rejects 20 aliases of a full page with every field of each breed before reading anything", async () => {
    const wholeBreed = WHOLE_BREED.slice(
      WHOLE_BREED.indexOf("{", WHOLE_BREED.indexOf("breed(")) + 1,
      WHOLE_BREED.lastIndexOf("}", WHOLE_BREED.lastIndexOf("}") - 1),
    );
    const start = database.statements.length;
    const result = await run(aliased(20, `breeds(first: 2000) { nodes { ${wholeBreed} } }`));
    // So large a document stops at the token limit, before any field is counted.
    expect(result.errors?.[0]?.message).toMatch(/2000 tokens/);
    expect(result.data).toBeUndefined();
    expect(database.statements.length).toBe(start);
  });

  it("rejects 20 aliases of a full page that stay within the field and alias limits", async () => {
    const source = aliased(
      20,
      "breeds(first: 2000) { nodes { slug name reading size { name } country { name } translations { name description } } }",
    );
    expect(measureDocument(graphql.parse(source)).fields).toBeLessThan(GRAPHQL_MAX_FIELDS);
    const start = database.statements.length;
    const result = await run(source);
    expect(result.errors).toHaveLength(1);
    expect(result.errors?.[0]?.message).toMatch(/cost/);
    expect(result.errors?.[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
    expect(result.data).toBeUndefined();
    expect(database.statements.length).toBe(start);
  });

  it.each([
    [
      "the default page size",
      "{ sizes { breeds { nodes { colors { breeds { nodes { slug } } } } } } }",
    ],
    [
      "full pages",
      "{ breeds(first: 2000) { nodes { country { breeds(first: 2000) { nodes { slug } } } } } }",
    ],
  ])("rejects breeds nested in the values of breeds at %s", async (_, source) => {
    const result = await run(source);
    expect(result.errors?.[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
    expect(result.data).toBeUndefined();
  });

  it("rejects a page of every breed that lists each one's clubs' groups and their sub-groups", async () => {
    const result = await run(
      "{ breeds(first: 2000) { nodes { recognitions { kennelClub { groups { children { name } } } } } } }",
    );
    expect(result.errors?.[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
  });

  it("rejects a page of every breed that lists the breed ids of each breed's values", async () => {
    const start = database.statements.length;
    const result = await run(BREED_IDS_OF_EVERY_VALUE);
    expect(result.errors?.[0]?.extensions).toMatchObject({ code: OPERATION_LIMIT_ERROR_CODE });
    expect(database.statements.length).toBe(start);
  });

  it("charges each connection for finding its breeds, even for a page of none", () => {
    const counts = "breeds(first: 2000) { nodes { colors { breeds(first: 0) { totalCount } } } }";
    expect(costOf(`{ ${counts} }`) * 20).toBeGreaterThan(GRAPHQL_MAX_COST);
    expect(costOf("{ breeds(first: 0) { totalCount } }")).toBe(
      costOf("{ breeds(first: 0) { __typename } }"),
    );
    expect(costOf("{ breeds(first: 0) { totalCount } }")).toBeGreaterThanOrEqual(10);
  });

  it("takes a page size given in a variable", async () => {
    const source = `query ($size: Int) ${aliased(20, "breeds(first: $size) { nodes { size { breedIds } } }")}`;
    expect((await run(source, { size: 2000 })).errors?.[0]?.extensions).toMatchObject({
      code: OPERATION_LIMIT_ERROR_CODE,
    });
    expect(await run(source, { size: 10 })).not.toHaveProperty("errors");
  });
});
