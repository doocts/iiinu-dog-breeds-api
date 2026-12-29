import { makeExecutableSchema } from "@graphql-tools/schema";
import Database from "better-sqlite3";
import { mkdtempSync, readFileSync, rmSync } from "fs";
import { createRequire } from "module";
import { tmpdir } from "os";
import { join } from "path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createSqlitePrisma } from "../../../src/services/sqlitePrisma";
import { LOCALES } from "../../registry/locales";
import { resolvers } from "../resolvers";
import { typeDefs } from "../typeDefs";

// Execute with the same (CommonJS) graphql instance @graphql-tools built the schema with.
const { graphql, GraphQLError } = createRequire(__filename)("graphql") as typeof import("graphql");
const schema = makeExecutableSchema({ typeDefs, resolvers });

const directory = mkdtempSync(join(tmpdir(), "iiinu-skeleton-"));
const file = join(directory, "test.db");
const prisma = createSqlitePrisma(`file:${file}`);

const run = (source: string) => graphql({ schema, source, contextValue: { prisma, GraphQLError } });

beforeAll(() => {
  // The table the release scripts create and write the data version into.
  const database = new Database(file);
  database.exec(readFileSync(join(__dirname, "../../../worker/migrations/0000_meta.sql"), "utf-8"));
  database.prepare(`INSERT INTO "_meta" (key, value) VALUES ('dataVersion', '0123abcd')`).run();
  database.close();
});

afterAll(async () => {
  await prisma.$disconnect();
  rmSync(directory, { recursive: true, force: true });
});

describe("locales", () => {
  it("lists the registry's languages in its order, each as a Locale value with its BCP 47 tag", async () => {
    const { data, errors } = await run("{ locales { code tag } }");
    expect(errors).toBeUndefined();
    expect(data).toEqual({
      locales: LOCALES.map((locale) => ({ code: locale.enumName, tag: locale.tag })),
    });
  });
});

describe("meta", () => {
  it("returns the data version the release recorded", async () => {
    const { data, errors } = await run("{ meta { dataVersion } }");
    expect(errors).toBeUndefined();
    expect(data).toEqual({ meta: { dataVersion: "0123abcd" } });
  });
});
