import { createRequire } from "node:module";
import { join } from "node:path";
import { makeExecutableSchema } from "@graphql-tools/schema";
import type { ExecutionResult } from "graphql";
import { DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver } from "graphql-scalars";
import { loadSourceData, type SourceData } from "../../data/load";
import { buildDataset } from "../../dataset/build";
import type { Dataset } from "../../dataset/rows";
import { createContext, type GraphqlContext } from "../context";
import { createResolvers } from "../resolvers";
import { buildSnapshot, type Snapshot } from "../snapshot";
import { createTypeDefs } from "../typeDefs";

// Execute with the same (CommonJS) graphql instance @graphql-tools built the schema with.
const { graphql, GraphQLError } = createRequire(__filename)("graphql") as typeof import("graphql");

const schema = makeExecutableSchema({
  typeDefs: createTypeDefs(),
  resolvers: createResolvers({ DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver }),
});

/** The fixture tree the tests answer from by default. */
export const FIXTURE = join(__dirname, "../../data/__tests__/fixtures/data");
/** The data in `data/`, for tests of what only its size shows. */
export const REAL_DATA = join(__dirname, "../../../data");
/** When every test dataset was built. */
export const BUILT_AT = new Date("2026-12-29T09:30:00.000Z");

export type TestApi = {
  /** The dataset the requests answer from, as a runtime would be given it. */
  dataset: Dataset;
  /** The context of one request, as the runtimes make it. */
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
};

type TestApiOptions = {
  /** The data tree to load: the fixture by default, or `data/` itself for what only its size shows. */
  dataRoot?: string;
  /** Changes the fixture data before its rows are built, for a case the tree does not have. */
  change?: (data: SourceData) => void;
};

/**
 * The API over the dataset `buildRows` makes from the fixture tree, as the runtimes serve it:
 * its requests share one snapshot, built when the first of them needs it.
 */
export const createTestApi = ({ dataRoot = FIXTURE, change }: TestApiOptions = {}): TestApi => {
  const data = loadSourceData(dataRoot);
  change?.(data);
  const dataset = buildDataset(data, BUILT_AT);

  let snapshot: Snapshot | undefined;
  const requestContext = () =>
    createContext(() => {
      snapshot ??= buildSnapshot(dataset);
      return snapshot;
    }, GraphQLError);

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

  return {
    dataset,
    createContext: requestContext,
    forgetSnapshot: () => {
      snapshot = undefined;
    },
    runQuery,
    executeQuery,
  };
};
