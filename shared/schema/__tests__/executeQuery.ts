import { makeExecutableSchema } from "@graphql-tools/schema";
import { createRequire } from "module";
import { resolvers } from "../resolvers";
import { typeDefs } from "../typeDefs";

// Execute with the same (CommonJS) graphql instance @graphql-tools built the schema with.
const { graphql, GraphQLError } = createRequire(__filename)("graphql") as typeof import("graphql");
const schema = makeExecutableSchema({ typeDefs, resolvers });

/** Runs a query on the real schema with a Prisma client (or a fake one), errors included. */
export const runQuery = (prisma: unknown, source: string) =>
  graphql({ schema, source, contextValue: { prisma, GraphQLError } });

/** Runs a query on the real schema with a Prisma client (or a fake one); throws on an error. */
export const executeQuery = async (
  prisma: unknown,
  source: string,
): Promise<Record<string, unknown>> => {
  const { data, errors } = await runQuery(prisma, source);
  if (errors) throw new Error(errors.map((error) => error.message).join("\n"));
  return data as Record<string, unknown>;
};
