/**
 * The Hono app and GraphQL Yoga server that the Node (src/app.ts) and Workers
 * (worker/src/index.ts) runtimes both serve. Only types are imported here: each runtime
 * passes the libraries from its own node_modules, so graphql's realm checks and Hono's
 * HTTPException instanceof check see one copy of each package.
 */

import type { useValidationRule } from "@envelop/core";
import type { makeExecutableSchema } from "@graphql-tools/schema";
import type { GraphQLError } from "graphql";
import type depthLimit from "graphql-depth-limit";
import type { createYoga } from "graphql-yoga";
import type { Hono, MiddlewareHandler } from "hono";
import type { bodyLimit } from "hono/body-limit";
import type { cors } from "hono/cors";
import type { HTTPException } from "hono/http-exception";
import type { secureHeaders } from "hono/secure-headers";
import { createContext, type GraphqlContext } from "../schema/context";
import { createResolvers } from "../schema/resolvers";
import type { ScalarResolvers } from "../schema/scalars";
import { loadSnapshot, type ReadTables } from "../schema/snapshot";
import { createSnapshotStore } from "../schema/snapshotStore";
import { createTypeDefs } from "../schema/typeDefs";
import {
  GRAPHQL_CORS_OPTIONS,
  GRAPHQL_DEPTH_LIMIT,
  GRAPHQL_MAX_BODY_BYTES,
  GRAPHQL_PATH,
  GRAPHQL_YOGA_OPTIONS,
  HEALTH_BODY,
  HEALTH_PATH,
  INTERNAL_SERVER_ERROR_BODY,
  NOT_FOUND_BODY,
  PAYLOAD_TOO_LARGE_BODY,
  serviceInfo,
} from "./graphqlServer";
import { useOperationLimits } from "./operationLimits";
import { useResponseBudget } from "./responseBudget";

/** The library exports the app is built from, imported by each runtime. */
export type GraphqlAppLibraries = {
  Hono: typeof Hono;
  HTTPException: typeof HTTPException;
  bodyLimit: typeof bodyLimit;
  cors: typeof cors;
  secureHeaders: typeof secureHeaders;
  createYoga: typeof createYoga;
  makeExecutableSchema: typeof makeExecutableSchema;
  useValidationRule: typeof useValidationRule;
  depthLimit: typeof depthLimit;
  GraphQLError: typeof GraphQLError;
  /** The resolvers of the custom scalars, from graphql-scalars. */
  scalars: ScalarResolvers;
};

type GraphqlAppOptions<Bindings extends object> = {
  libraries: GraphqlAppLibraries;
  /** The runtime named by the root route. */
  runtime: Parameters<typeof serviceInfo>[0];
  /** The tag that opens the unexpected-error log line, such as "server" or "worker". */
  logTag: string;
  /** How the snapshot's tables are read in one consistent read, given the runtime's bindings. */
  readTables: (bindings: Bindings) => ReadTables;
  /** The data version a snapshot is kept for; a new one loads a new snapshot. One by default. */
  dataVersion?: (bindings: Bindings) => string;
  /** Whether requests wait on a snapshot load another request started (snapshotStore.ts). */
  shareLoads: boolean;
  /** The runtime's response cache, run on the GraphQL path after the body limit. */
  responseCache: MiddlewareHandler;
};

export const createGraphqlApp = <Bindings extends object>({
  libraries,
  runtime,
  logTag,
  readTables,
  dataVersion,
  shareLoads,
  responseCache,
}: GraphqlAppOptions<Bindings>): Hono<{ Bindings: Bindings }> => {
  const { Hono, HTTPException, bodyLimit, cors, secureHeaders } = libraries;
  // One per app, which each runtime builds once: the Worker per isolate, Node per process.
  const snapshots = createSnapshotStore({ shareLoads });

  const yoga = libraries.createYoga<Bindings>({
    ...GRAPHQL_YOGA_OPTIONS,
    schema: libraries.makeExecutableSchema({
      typeDefs: createTypeDefs(),
      resolvers: createResolvers(libraries.scalars),
    }),
    context: (bindings) =>
      createContext(
        () =>
          snapshots.get(dataVersion?.(bindings) ?? "", () => loadSnapshot(readTables(bindings))),
        libraries.GraphQLError,
      ),
    plugins: [
      // Token, field and alias limits run before the built-in validation rules.
      useOperationLimits(libraries.GraphQLError),
      // Bounds the bytes and the time a document can take, whatever the cost estimate made of
      // it; the time from when the data is loaded.
      useResponseBudget(libraries.GraphQLError, {
        startsWhen: (context) => (context as GraphqlContext).snapshot(),
      }),
      libraries.useValidationRule(libraries.depthLimit(GRAPHQL_DEPTH_LIMIT)),
    ],
  });

  const app = new Hono<{ Bindings: Bindings }>();

  app.use(secureHeaders());

  app.use(
    GRAPHQL_PATH,
    cors(GRAPHQL_CORS_OPTIONS),
    bodyLimit({
      maxSize: GRAPHQL_MAX_BODY_BYTES,
      onError: (c) => c.json(PAYLOAD_TOO_LARGE_BODY, 413),
    }),
    responseCache,
  );

  app.get(HEALTH_PATH, (c) => c.json(HEALTH_BODY));
  app.get("/", (c) => c.json(serviceInfo(runtime)));
  app.on(["GET", "POST"], GRAPHQL_PATH, (c) => yoga.fetch(c.req.raw, c.env));

  app.notFound((c) => c.json(NOT_FOUND_BODY, 404));

  app.onError((err, c) => {
    if (err instanceof HTTPException) return err.getResponse();
    console.error(`[${logTag}][${c.req.method}] ${c.req.path}`, err);
    return c.json(INTERNAL_SERVER_ERROR_BODY, 500);
  });

  return app;
};
