import { useValidationRule } from "@envelop/core";
import { makeExecutableSchema } from "@graphql-tools/schema";
import type { PrismaClient } from "@prisma/client";
import { GraphQLError } from "graphql";
import depthLimit from "graphql-depth-limit";
import { DateResolver, DateTimeResolver, HexColorCodeResolver, URLResolver } from "graphql-scalars";
import { createYoga } from "graphql-yoga";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { HTTPException } from "hono/http-exception";
import { secureHeaders } from "hono/secure-headers";
import { createGraphqlApp } from "../shared/http/graphqlApp";
import { responseCache } from "./middleware/responseCache";
import { prismaReadTables } from "./services/readTables";

/**
 * The Node server's Hono app; src/main.ts serves it with the SQLite client. It keeps the
 * snapshot it loads for as long as the process runs: restart it after reloading the database.
 */
export const createApp = (prisma: PrismaClient) =>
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
    readTables: () => prismaReadTables(prisma),
    shareLoads: true,
    responseCache: responseCache(),
  });
