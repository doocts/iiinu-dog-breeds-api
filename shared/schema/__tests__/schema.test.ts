import { makeExecutableSchema } from "@graphql-tools/schema";
import { DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver } from "graphql-scalars";
import { createRequire } from "module";
import { describe, expect, it } from "vitest";
import { createResolvers } from "../resolvers";
import { createTypeDefs } from "../typeDefs";

const schema = makeExecutableSchema({
  typeDefs: createTypeDefs(),
  resolvers: createResolvers({ DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver }),
});
// Print with the same (CommonJS) graphql instance that @graphql-tools built the schema with.
const { printSchema } = createRequire(__filename)("graphql") as typeof import("graphql");

// Duck-typed: @graphql-tools and the test can load different copies of graphql (ESM and
// CommonJS), and graphql's instanceof-based guards throw across copies.
type Described = { name: string; description?: string | null };
type TypeLike = Described & {
  getFields?: () => Record<string, Described & { args?: readonly Described[] }>;
  getValues?: () => readonly Described[];
};

/** Every type, field, argument, input field and enum value with no description, by path. */
const undescribed = (): string[] => {
  const missing: string[] = [];
  const check = (path: string, element: Described) => {
    if (!element.description?.trim()) missing.push(path);
  };
  for (const type of Object.values(schema.getTypeMap()) as TypeLike[]) {
    if (type.name.startsWith("__")) continue;
    check(type.name, type);
    for (const field of Object.values(type.getFields?.() ?? {})) {
      check(`${type.name}.${field.name}`, field);
      for (const argument of field.args ?? [])
        check(`${type.name}.${field.name}(${argument.name})`, argument);
    }
    for (const value of type.getValues?.() ?? []) check(`${type.name}.${value.name}`, value);
  }
  return missing;
};

describe("the public schema", () => {
  // Update the snapshot only for a change to the contract you mean to make, and record it in
  // CHANGELOG.md.
  it("is unchanged", async () => {
    await expect(`${printSchema(schema)}\n`).toMatchFileSnapshot("__snapshots__/schema.graphql");
  });

  it("describes every type, field, argument, input field and enum value", () => {
    expect(undescribed()).toEqual([]);
  });
});
