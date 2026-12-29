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
  loadRecognitionBreeds,
  type RecognitionBreeds,
} from "./breedLinks";
import { type BreedListIndex, loadBreedList } from "./breedList";
import {
  type BreedLookup,
  type BreedRowsLoader,
  createBreedLookup,
  createBreedRowsLoader,
} from "./breedRows";
import { once } from "./once";
import { createReferenceLoader, type Reference } from "./reference";
import { cachedOnce, type ValueCache } from "./valueCache";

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
  /** The breeds of every kennel club and of every group. */
  recognitionBreeds: () => Promise<RecognitionBreeds>;
  /** Every breed as the list orders, filters and searches it in a language. */
  breedList: (locale: LocaleCode) => Promise<BreedListIndex>;
  /** The rows of sets of breeds, every set of the request read in batches (breedRows.ts). */
  breedRows: BreedRowsLoader;
  /** Breeds by slug, current or former, every slug of the request read in batches. */
  findBreed: BreedLookup;
}>;

export type GraphqlContext = Readonly<{
  prisma: PrismaClient;
  /** The runtime's own GraphQLError, so that Yoga shows the message instead of masking it. */
  GraphQLError: typeof GraphQLError;
  reader: RequestReader;
}>;

/**
 * The reads of one request. With a value cache, the values built from whole tables come from
 * it once built (the list keys once per language); a breed's own rows (breedRows.ts) are never
 * cached, since each read is of one breed or one page.
 */
export const createRequestReader = (prisma: PrismaClient, cache?: ValueCache): RequestReader => {
  const recognitionBreeds = cachedOnce(cache, "breeds:recognitions", () =>
    loadRecognitionBreeds(prisma),
  );
  const breedLists = new Map<LocaleCode, () => Promise<BreedListIndex>>();
  return {
    reference: createReferenceLoader(prisma, cache),
    locales: once(() => prisma.locale.findMany({ orderBy: { position: "asc" } })),
    attributeBreeds: cachedOnce(cache, "breeds:attributes", () => loadAttributeBreeds(prisma)),
    diseaseBreeds: cachedOnce(cache, "breeds:diseases", () => loadDiseaseBreeds(prisma)),
    groupBreeds: async () => (await recognitionBreeds()).byGroup,
    recognitionBreeds,
    breedList: (locale) => {
      let read = breedLists.get(locale);
      if (!read) {
        read = cachedOnce(cache, `breeds:list:${locale}`, () => loadBreedList(prisma, locale));
        breedLists.set(locale, read);
      }
      return read();
    },
    breedRows: createBreedRowsLoader(prisma),
    findBreed: createBreedLookup(prisma),
  };
};

/** The context of one request. */
export const createContext = (
  prisma: PrismaClient,
  GraphQLErrorClass: typeof GraphQLError,
  cache?: ValueCache,
): GraphqlContext => ({
  prisma,
  GraphQLError: GraphQLErrorClass,
  reader: createRequestReader(prisma, cache),
});
