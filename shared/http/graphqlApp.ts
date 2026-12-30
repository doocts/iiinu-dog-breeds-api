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
import type { Dataset } from "../dataset/rows";
import { createContext, type GraphqlContext } from "../schema/context";
import { createResolvers } from "../schema/resolvers";
import type { ScalarResolvers } from "../schema/scalars";
import { buildSnapshot, type Snapshot } from "../schema/snapshot";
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

type GraphqlAppOptions = {
  libraries: GraphqlAppLibraries;
  /** The runtime named by the root route. */
  runtime: Parameters<typeof serviceInfo>[0];
  /** The tag that opens the unexpected-error log line, such as "server" or "worker". */
  logTag: string;
  /**
   * The dataset the API answers from: the Worker's bundled file or the rows Node built when it
   * started. Called once, by the first request that needs the data, and again only if that
   * call or the snapshot built from it fails.
   */
  loadDataset: () => Dataset;
  /** The runtime's response cache, run on the GraphQL path after the body limit. */
  responseCache: MiddlewareHandler;
};

export const createGraphqlApp = <Bindings extends object>({
  libraries,
  runtime,
  logTag,
  loadDataset,
  responseCache,
}: GraphqlAppOptions): Hono<{ Bindings: Bindings }> => {
  const { Hono, HTTPException, bodyLimit, cors, secureHeaders } = libraries;
  // One per app, which each runtime builds once: the Worker per isolate, Node per process. The
  // build runs inside one request without awaiting anything, so no other request sees it half
  // done. The app does not keep the dataset: the snapshot keeps the rows it uses, and the rest
  // can be collected unless the loader holds them (the Worker's bundled text it always does).
  let snapshot: Snapshot | undefined;
  const currentSnapshot = () => {
    snapshot ??= buildSnapshot(loadDataset());
    return snapshot;
  };

  const yoga = libraries.createYoga<Bindings>({
    ...GRAPHQL_YOGA_OPTIONS,
    schema: libraries.makeExecutableSchema({
      typeDefs: createTypeDefs(),
      resolvers: createResolvers(libraries.scalars),
    }),
    context: () => createContext(currentSnapshot, libraries.GraphQLError),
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
