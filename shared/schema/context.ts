/**
 * What every resolver of one request receives. The language is not here: each root field
 * takes its own `locale` and hands it down in the values it returns, so two root fields of one
 * document can answer in two languages.
 */
import type { GraphQLError } from "graphql";
import type { BreedConnection } from "./breedList";
import { once } from "./once";
import type { Snapshot } from "./snapshot";

export type GraphqlContext = Readonly<{
  /** The runtime's own GraphQLError, so that Yoga shows the message instead of masking it. */
  GraphQLError: typeof GraphQLError;
  /**
   * The dataset (snapshot.ts). Root fields await it; every field below answers from the value
   * the root field returned, without waiting.
   */
  snapshot: () => Promise<Snapshot>;
  /** The connections the request has worked out, so that one asked for twice is worked out once. */
  connections: Map<string, BreedConnection>;
}>;

/** The context of one request, which reads the snapshot with `snapshot` when it first needs it. */
export const createContext = (
  snapshot: () => Promise<Snapshot>,
  GraphQLErrorClass: typeof GraphQLError,
): GraphqlContext => ({
  GraphQLError: GraphQLErrorClass,
  snapshot: once(snapshot),
  connections: new Map(),
});
