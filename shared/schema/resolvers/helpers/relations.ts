import type { Prisma, PrismaClient } from "@prisma/client";
import type DataLoader from "dataloader";
import type { GraphQLError } from "graphql";
import type { LocalizedRow, SluggedRow } from "../../../types/domain";
import type { LocaleCode } from "../../../types/locales";
import { toConnection, withLocale } from "../../../utils/locale";
import {
  type AnyDelegate,
  type BreedManyToManySingular,
  delegateOf,
  findManyWithBreedIds,
  groupBreedIdsByForeignKey,
  groupBy,
  PLURAL_BY_BREED_MANY_TO_MANY_SINGULAR,
} from "./delegates";
import { logFailure } from "./errorLog";
import { requestLoader } from "./requestLoader";
import { MAX_KEYS_PER_QUERY } from "./translation";

const RELATION_SELECT = {
  id: true,
  nameEn: true,
  nameJa: true,
  slug: true,
} as const;

/** Breed rows in master/disease breed lists: every column plus size, country and role. */
export const BREED_NESTED_INCLUDE = {
  size: { select: RELATION_SELECT },
  country: { select: RELATION_SELECT },
  role: { select: RELATION_SELECT },
} as const;

/**
 * The GraphQL context of one request; loaders are kept per context. `GraphQLError` is the
 * runtime's own copy, for errors that Yoga must show rather than mask.
 */
export type RequestContext = { prisma: PrismaClient; GraphQLError: typeof GraphQLError };

type Breed = SluggedRow;

/** Rows grouped by the string in `column`, as a batch result. */
const groupByColumn = <Row extends Record<string, unknown>>(
  rows: Row[],
  column: string,
): Map<string, Row[]> =>
  groupBy(
    rows.flatMap((row) => {
      const key = row[column];
      return typeof key === "string" ? [[key, row] as const] : [];
    }),
  );

/** Breeds per value of a Breed foreign key column. */
const breedsByForeignKey = (
  context: RequestContext,
  foreignKey: string,
): DataLoader<string, Breed[]> =>
  requestLoader(
    context,
    `breedsByForeignKey:${foreignKey}`,
    (values) =>
      logFailure(
        "[graphql][resolveBreedsByForeignKey] failed",
        { foreignKey, values: values.length },
        async () => {
          const rows = (await context.prisma.breed.findMany({
            where: { [foreignKey]: { in: values } } as Prisma.BreedWhereInput,
            include: BREED_NESTED_INCLUDE,
            orderBy: { id: "asc" },
          })) as Breed[];
          return groupByColumn(rows, foreignKey);
        },
      ),
    () => [],
  );

/** Breed ids per value of a Breed foreign key column. */
const breedIdsByForeignKey = (
  context: RequestContext,
  foreignKey: string,
): DataLoader<string, number[]> =>
  requestLoader(
    context,
    `breedIdsByForeignKey:${foreignKey}`,
    (values) =>
      logFailure(
        "[graphql][resolveBreedIdsByForeignKey] failed",
        { foreignKey, values: values.length },
        async () => {
          const rows = (await context.prisma.breed.findMany({
            where: { [foreignKey]: { in: values } } as Prisma.BreedWhereInput,
            select: { id: true, [foreignKey]: true } as unknown as Prisma.BreedSelect,
            orderBy: { id: "asc" },
          })) as Array<{ id: number } & Record<string, unknown>>;
          return groupBreedIdsByForeignKey(rows, foreignKey);
        },
      ),
    () => [],
  );

/** Breed ids per slug of a row joined to Breed through a join table. */
const breedIdsByManyToMany = (
  context: RequestContext,
  singular: BreedManyToManySingular,
): DataLoader<string, number[]> =>
  requestLoader(
    context,
    `breedIdsByManyToMany:${singular}`,
    (slugs) =>
      logFailure(
        `[graphql][resolveManyToManyToBreedIds] ${singular} failed`,
        { slugs: slugs.length },
        async () => {
          const records = await findManyWithBreedIds(
            delegateOf<AnyDelegate>(context.prisma, singular),
            { slug: { in: slugs } },
          );
          return new Map(records.map((record) => [record.slug, record.breedIds]));
        },
      ),
    () => [],
  );

/** Breeds per slug of a row joined to Breed through a join table. */
const breedsByManyToMany = (
  context: RequestContext,
  singular: BreedManyToManySingular,
): DataLoader<string, Breed[]> =>
  requestLoader(
    context,
    `breedsByManyToMany:${singular}`,
    (slugs) =>
      logFailure(
        `[graphql][resolveManyToManyToBreed] ${singular} failed`,
        { slugs: slugs.length },
        async () => {
          const records = (await delegateOf<AnyDelegate>(context.prisma, singular).findMany({
            where: { slug: { in: slugs } },
            include: { breeds: { include: BREED_NESTED_INCLUDE } },
          })) as Array<SluggedRow & { breeds: Breed[] }>;
          return new Map(records.map((record) => [record.slug, record.breeds]));
        },
      ),
    () => [],
  );

/** The rows of a join-table relation per breed slug. */
const manyToManyByBreed = (
  context: RequestContext,
  singular: BreedManyToManySingular,
): DataLoader<string, SluggedRow[]> => {
  const field = PLURAL_BY_BREED_MANY_TO_MANY_SINGULAR[singular];
  return requestLoader(
    context,
    `manyToManyByBreed:${singular}`,
    (breedSlugs) =>
      logFailure(
        `[graphql][resolveManyToManyFromBreed] ${singular} failed`,
        { breedSlugs: breedSlugs.length },
        async () => {
          const breeds = (await context.prisma.breed.findMany({
            where: { slug: { in: breedSlugs } },
            select: { slug: true, [field]: true } as Prisma.BreedSelect,
          })) as unknown as Array<{ slug: string } & Record<string, SluggedRow[]>>;
          return new Map(breeds.map((breed) => [breed.slug, breed[field] ?? []]));
        },
      ),
    () => [],
  );
};

const connectionsByRows = new WeakMap<object, Map<LocaleCode, unknown>>();

/**
 * The connection of a loaded list in `locale`, built once per list: every breed of a
 * size asks for the same list, and rebuilding it each time costs more than the query.
 */
const connectionOf = <Row extends LocalizedRow>(rows: Row[], locale: LocaleCode) => {
  let byLocale = connectionsByRows.get(rows);
  if (!byLocale) {
    byLocale = new Map();
    connectionsByRows.set(rows, byLocale);
  }
  let connection = byLocale.get(locale) as ReturnType<typeof toConnection<Row>> | undefined;
  if (!connection) {
    connection = toConnection(withLocale(rows, locale));
    byLocale.set(locale, connection);
  }
  return connection;
};

export const resolveBreedsByForeignKey = async (
  context: RequestContext,
  foreignKey: string,
  value: string | null | undefined,
  locale: LocaleCode,
) => {
  if (!value) return toConnection([]);
  return connectionOf(await breedsByForeignKey(context, foreignKey).load(value), locale);
};

export const resolveBreedsField = (
  row: LocalizedRow,
  locale: LocaleCode,
  fallback: () => unknown,
): unknown => {
  if (Array.isArray(row._prefetchedBreeds)) {
    return toConnection(withLocale(row._prefetchedBreeds as LocalizedRow[], locale));
  }
  return fallback();
};

export const resolveBreedIdsByForeignKey = async (
  context: RequestContext,
  foreignKey: string,
  value: string | null | undefined,
): Promise<number[]> => {
  if (!value) return [];
  return breedIdsByForeignKey(context, foreignKey).load(value);
};

export const resolveManyToManyFromBreed = async (
  context: RequestContext,
  singular: BreedManyToManySingular,
  breedSlug: string | null | undefined,
  locale: LocaleCode,
) => {
  if (!breedSlug) return toConnection([]);
  return connectionOf(await manyToManyByBreed(context, singular).load(breedSlug), locale);
};

export const resolveManyToManyToBreedIds = async (
  context: RequestContext,
  singular: BreedManyToManySingular,
  slug: string | null | undefined,
): Promise<number[]> => {
  if (!slug) return [];
  return breedIdsByManyToMany(context, singular).load(slug);
};

export const resolveManyToManyToBreed = async (
  context: RequestContext,
  singular: BreedManyToManySingular,
  slug: string | null | undefined,
  locale: LocaleCode,
) => {
  if (!slug) return toConnection([]);
  return connectionOf(await breedsByManyToMany(context, singular).load(slug), locale);
};

/** Rows of a model that holds a breed's slug (media, aliases), per breed slug. */
export const resolveBreedChildren = (
  context: RequestContext,
  model: "breedMedia" | "breedAlias",
  breedSlug: string,
): Promise<LocalizedRow[]> =>
  requestLoader(
    context,
    `breedChildren:${model}`,
    async (breedSlugs) => {
      const rows = await delegateOf<AnyDelegate<LocalizedRow>>(context.prisma, model).findMany({
        // A longer list of slugs exceeds the values one D1 query can bind, and splitting it
        // would take more queries for more breeds: the whole table is one query.
        ...(breedSlugs.length <= MAX_KEYS_PER_QUERY && {
          where: { breedSlug: { in: breedSlugs } },
        }),
        orderBy: model === "breedMedia" ? [{ order: "asc" }, { id: "asc" }] : { id: "asc" },
      });
      return groupByColumn(rows, "breedSlug");
    },
    () => [],
  ).load(breedSlug);
