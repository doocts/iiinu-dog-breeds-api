import { useValidationRule } from "@envelop/core";
import { makeExecutableSchema } from "@graphql-tools/schema";
import { GraphQLError } from "graphql";
import depthLimit from "graphql-depth-limit";
import { DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver } from "graphql-scalars";
import { createYoga } from "graphql-yoga";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import type { Dataset } from "../shared/dataset/rows";
import { createGraphqlApp } from "../shared/http/graphqlApp";
import { responseCache } from "./middleware/responseCache";

/**
 * The Node server's Hono app, answering from the dataset `loadDataset` returns; src/main.ts
 * serves it with the rows it built from `data/` when it started. Restart the server after
 * editing the data.
 */
export const createApp = (loadDataset: () => Dataset) =>
  createGraphqlApp({
    libraries: {
      Hono,
      HTTPException,
      bodyLimit,
      cors,
      secureHeaders,
      createYoga,
      makeExecutableSchema,
      useValidationRule,
      depthLimit,
      GraphQLError,
      scalars: { DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver },
    },
    runtime: "hono",
    logTag: "server",
    loadDataset,
    responseCache: responseCache(),
  });
