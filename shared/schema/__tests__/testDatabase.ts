import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { makeExecutableSchema } from "@graphql-tools/schema";
import { PrismaBetterSqlite3 } from "@prisma/adapter-better-sqlite3";
import { PrismaClient } from "@prisma/client";
import Database from "better-sqlite3";
import type { ExecutionResult } from "graphql";
import { DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver } from "graphql-scalars";
import { buildRows } from "../../../prisma/seeds/rows";
import { prismaReadTables } from "../../../src/services/readTables";
import { toInsertSql } from "../../../worker/scripts/seedSql";
import { loadSeedData, type SeedData } from "../../data/load";
import { createContext, type GraphqlContext } from "../context";
import { createResolvers } from "../resolvers";
import { loadSnapshot } from "../snapshot";
import { createSnapshotStore, type SnapshotStore } from "../snapshotStore";
import { createTypeDefs } from "../typeDefs";

// Execute with the same (CommonJS) graphql instance @graphql-tools built the schema with.
const { graphql, GraphQLError } = createRequire(__filename)("graphql") as typeof import("graphql");

const schema = makeExecutableSchema({
  typeDefs: createTypeDefs(),
  resolvers: createResolvers({ DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver }),
});

const FIXTURE = join(__dirname, "../../data/__tests__/fixtures/data");
const MIGRATIONS = join(__dirname, "../../../worker/migrations");
/** The data in `data/`, for tests of what only its size shows. */
export const REAL_DATA = join(__dirname, "../../../data");

/** One SQL statement Prisma sent, with the number of values bound to it. */
export type Statement = { sql: string; params: unknown[]; boundValues: number };

export type MeasuredQuery = {
  data: Record<string, unknown>;
  /** The statements the document sent, in order. */
  sent: string[];
  /** The most values bound to one statement. */
  maxBoundValues: number;
};

export type TestDatabase = {
  prisma: PrismaClient;
  /** Every statement Prisma has sent, in order. Empty it to start counting afresh. */
  statements: Statement[];
  /** The context of one request, as the Node server makes it. */
  createContext: () => GraphqlContext;
  /** Lets go of the snapshot, as a new process or isolate starts without one. */
  forgetSnapshot: () => void;
  /** Runs a document as one request would, and returns the whole result, errors included. */
  runQuery: (
    document: string,
    variables?: Record<string, unknown>,
    context?: GraphqlContext,
  ) => Promise<ExecutionResult>;
  /** Runs a document as one request would; throws on any error. The data is what the JSON
   * response carries (a DateTime as its ISO text). */
  executeQuery: (
    document: string,
    variables?: Record<string, unknown>,
  ) => Promise<Record<string, unknown>>;
  /** Runs a document and returns the statements it sent. */
  measureQuery: (document: string, variables?: Record<string, unknown>) => Promise<MeasuredQuery>;
  close: () => Promise<void>;
};

type TestDatabaseOptions = {
  /** The data tree to load: the fixture by default, or `data/` itself for what only its size shows. */
  dataRoot?: string;
  /** Changes the fixture data before its rows are built, for a case the tree does not have. */
  change?: (data: SeedData) => void;
  /** Rows of `_meta`, as a release writes them. None by default, as in a fresh database. */
  meta?: Record<string, string>;
};

/**
 * A SQLite database of its own, made with the D1 init SQL and filled with the rows `buildRows`
 * makes from the fixture tree, read through the same Prisma adapter the Node server uses. Its
 * requests share one snapshot, as those of one Node process do.
 */
export const createTestDatabase = ({
  dataRoot = FIXTURE,
  change,
  meta = {},
}: TestDatabaseOptions = {}): TestDatabase => {
  const directory = mkdtempSync(join(tmpdir(), "iiinu-schema-"));
  const file = join(directory, "test.db");
  const database = new Database(file);
  // A throwaway file: waiting for the disk after each of the schema's statements took seconds.
  database.pragma("journal_mode = MEMORY");
  database.pragma("synchronous = OFF");
  database.exec(readFileSync(join(MIGRATIONS, "0000_meta.sql"), "utf8"));
  database.exec(readFileSync(join(MIGRATIONS, "0001_init.sql"), "utf8"));
  const data = loadSeedData(dataRoot);
  change?.(data);
  // buildRows lists the tables parents first. One transaction, or each row waits for a sync.
  database.transaction(() => {
    for (const [table, rows] of Object.entries(buildRows(data))) {
      for (const row of rows as Record<string, unknown>[]) database.exec(toInsertSql(table, row));
    }
  })();
  for (const [key, value] of Object.entries(meta)) {
    database.prepare(`INSERT INTO "_meta" (key, value) VALUES (?, ?)`).run(key, value);
  }
  database.close();

  const prisma = new PrismaClient({
    adapter: new PrismaBetterSqlite3({ url: `file:${file}` }),
    log: [{ emit: "event", level: "query" }],
  });
  const statements: Statement[] = [];
  prisma.$on("query", (event) => {
    const params = JSON.parse(event.params) as unknown[];
    statements.push({ sql: event.query, params, boundValues: params.length });
  });

  let snapshots: SnapshotStore = createSnapshotStore({ shareLoads: true });
  const readTables = prismaReadTables(prisma);
  const requestContext = () =>
    createContext(() => snapshots.get("", () => loadSnapshot(readTables)), GraphQLError);

  const runQuery = (
    document: string,
    variables?: Record<string, unknown>,
    context?: GraphqlContext,
  ) =>
    graphql({
      schema,
      source: document,
      variableValues: variables ?? null,
      // A context of its own, as each request gets.
      contextValue: context ?? requestContext(),
    });

  const executeQuery = async (document: string, variables?: Record<string, unknown>) => {
    const { data, errors } = await runQuery(document, variables);
    if (errors) throw new Error(errors.map((error) => error.message).join("\n"));
    return JSON.parse(JSON.stringify(data)) as Record<string, unknown>;
  };

  const measureQuery = async (document: string, variables?: Record<string, unknown>) => {
    const start = statements.length;
    const data = await executeQuery(document, variables);
    const sent = statements.slice(start);
    return {
      data,
      sent: sent.map((statement) => statement.sql),
      maxBoundValues: Math.max(0, ...sent.map((statement) => statement.boundValues)),
    };
  };

  const close = async () => {
    await prisma.$disconnect();
    rmSync(directory, { recursive: true, force: true });
  };

  return {
    prisma,
    statements,
    createContext: requestContext,
    forgetSnapshot: () => {
      snapshots = createSnapshotStore({ shareLoads: true });
    },
    runQuery,
    executeQuery,
    measureQuery,
    close,
  };
};
