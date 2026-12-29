/**
 * What every resolver of one request receives. The language is not here: each root field
 * takes its own `locale` and hands it down in the values it returns, so two root fields of one
 * document can answer in two languages.
 */
import type { PrismaClient } from "@prisma/client";
import type { GraphQLError } from "graphql";
import type { LocaleCode } from "../registry/locales";
import {
  type BreedSlugsByValue,
  loadAttributeBreeds,
  loadDiseaseBreeds,
  loadGroupBreeds,
} from "./breedLinks";
import { once } from "./once";
import { createReferenceLoader, type Reference } from "./reference";

type LocaleRow = Awaited<ReturnType<PrismaClient["locale"]["findMany"]>>[number];

/** Reads for one request, each sent once however many fields ask for it. */
export type RequestReader = Readonly<{
  /** The reference data in a language. */
  reference: (locale: LocaleCode) => Reference;
  /** The rows of the Locale table, in the registry's order. */
  locales: () => Promise<readonly LocaleRow[]>;
  /** The breeds of every attribute value (see breedLinks.ts). */
  attributeBreeds: () => Promise<BreedSlugsByValue>;
  /** The breeds of every disease. */
  diseaseBreeds: () => Promise<BreedSlugsByValue>;
  /** The breeds filed in every kennel club group. */
  groupBreeds: () => Promise<BreedSlugsByValue>;
}>;

export type GraphqlContext = Readonly<{
  prisma: PrismaClient;
  /** The runtime's own GraphQLError, so that Yoga shows the message instead of masking it. */
  GraphQLError: typeof GraphQLError;
  reader: RequestReader;
}>;

export const createRequestReader = (prisma: PrismaClient): RequestReader => ({
  reference: createReferenceLoader(prisma),
  locales: once(() => prisma.locale.findMany({ orderBy: { position: "asc" } })),
  attributeBreeds: once(() => loadAttributeBreeds(prisma)),
  diseaseBreeds: once(() => loadDiseaseBreeds(prisma)),
  groupBreeds: once(() => loadGroupBreeds(prisma)),
});

/** The context of one request. */
export const createContext = (
  prisma: PrismaClient,
  GraphQLErrorClass: typeof GraphQLError,
): GraphqlContext => ({
  prisma,
  GraphQLError: GraphQLErrorClass,
  reader: createRequestReader(prisma),
});
