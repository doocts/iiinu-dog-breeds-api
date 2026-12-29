import type { GraphQLResolveInfo } from "graphql";
import type { LocalizedRow, SluggedRow } from "../../types/domain";
import { FALLBACK_LOCALE, LOCALES, type LocaleCode } from "../../types/locales";
import { BREED_SINGLE_RELATIONS, isMasterOfKind, MASTERS, type Master } from "../../types/masters";
import { resolveLocale, toConnection, withLocale } from "../../utils/locale";
import { selectedFieldNames } from "../../utils/selectedFields";
import {
  getBreed,
  getDisease,
  getKennelClub,
  getMaster,
  getRelatedMaster,
  listBreeds,
  listDiseases,
  listKennelClubs,
  listMasters,
  loadBreedsDiscoveryIndex,
  type RequestContext,
  resolveBreedChildren,
  resolveBreedIdsByForeignKey,
  resolveBreedsByForeignKey,
  resolveBreedsField,
  resolveManyToManyFromBreed,
  resolveManyToManyToBreed,
  resolveManyToManyToBreedIds,
} from "./helpers";
import { BREED_TEXT_FIELDS } from "./helpers/breed";
import {
  type BreedManyToManySingular,
  PLURAL_BY_BREED_MANY_TO_MANY_SINGULAR,
} from "./helpers/delegates";
import { resolveDescendantBreedIds } from "./helpers/descendants";
import {
  aliasNameOf,
  breedTranslationValue,
  type DiseaseTranslationRow,
  diseaseTranslationOf,
  loadBreedTranslation,
  type SharedTranslationRow,
  sharedTranslationOf,
  translationModelOf,
} from "./helpers/translation";

type LocaleArgs = {
  locale?: string | null;
};

type BreedArgs = LocaleArgs & {
  sort?: string;
  filter?: string;
};

type BreedsDiscoveryIndexArgs = {
  locale: string;
  filter?: string | null;
};

type LocalesArgs = {
  locales?: string[] | null;
};

type IdArgs = LocaleArgs & {
  id?: string | null;
  slug?: string | null;
};

type Context = RequestContext;

/** The language a query's `locale` argument names. */
const localeArgument = (args: LocaleArgs, context: Context): LocaleCode =>
  resolveLocale(args.locale, context.GraphQLError);

/** The field's own `locale` argument, else the locale the parent row was loaded with. */
const localeOf = (row: LocalizedRow, args: LocaleArgs, context: Context): LocaleCode =>
  args.locale == null ? (row.locale ?? FALLBACK_LOCALE) : localeArgument(args, context);

/** The languages a `translations(locales:)` argument names, each once; all when left out. */
const localesArgument = (args: LocalesArgs, context: Context): LocaleCode[] =>
  args.locales == null
    ? LOCALES.map((locale) => locale.code)
    : [...new Set(args.locales.map((locale) => resolveLocale(locale, context.GraphQLError)))];

/** A breed text in the row's locale; empty when there is none, as the field has always been. */
const breedText =
  (field: string) =>
  async (row: SluggedRow, _args: unknown, context: Context): Promise<string> =>
    ((await breedTranslationValue(context, row, field)) as string | null) ?? "";

/** A breed translation column that is null when the language has no value. */
const breedTranslationColumn =
  (column: string) =>
  (row: SluggedRow, _args: unknown, context: Context): Promise<string | number | null> =>
    breedTranslationValue(context, row, column);

/** The translation columns a BreedTranslation selection reads. */
const BREED_TRANSLATION_COLUMNS = new Set(["name", "reading", ...BREED_TEXT_FIELDS]);

/** A row's translation in a language, or null when it has none. */
type TranslationOf<Row> = (
  context: Context,
  row: SluggedRow,
  locale: LocaleCode,
) => Promise<Row | null>;

/**
 * Resolvers of a row whose texts come from a translation table: `name` and `description` in
 * the row's locale (empty when there is none, as they have always been), `translations`,
 * `extraColumns`, and with `reading`, the fields of a type whose rows have a reading.
 */
const translatedRowResolvers = <Row extends SharedTranslationRow>(
  translationOf: TranslationOf<Row>,
  { reading = false, extraColumns = [] as string[] } = {},
) => {
  const inRowLocale = (row: SluggedRow, context: Context) =>
    translationOf(context, row, row.locale ?? FALLBACK_LOCALE);
  const column =
    (name: string) =>
    async (row: SluggedRow, _args: unknown, context: Context): Promise<unknown> =>
      ((await inRowLocale(row, context)) as Record<string, unknown> | null)?.[name] ?? null;
  return {
    name: async (row: SluggedRow, _args: unknown, context: Context) =>
      (await inRowLocale(row, context))?.name ?? "",
    description: async (row: SluggedRow, _args: unknown, context: Context) =>
      (await inRowLocale(row, context))?.description ?? "",
    ...Object.fromEntries(
      [...(reading ? ["reading", "sortOrder", "indexHeading"] : []), ...extraColumns].map(
        (name) => [name, column(name)],
      ),
    ),
    translations: (row: SluggedRow, args: LocalesArgs, context: Context) =>
      Promise.all(
        localesArgument(args, context).map(async (locale) => ({
          ...(await translationOf(context, row, locale)),
          locale,
        })),
      ),
  };
};

/** Resolvers of a master's or kennel club's texts, from the shared Translation table. */
const sharedTranslationResolvers = (modelOf: (row: SluggedRow) => string, reading = false) =>
  translatedRowResolvers(
    (context, row, locale) => sharedTranslationOf(context, modelOf(row), row.slug, locale),
    { reading },
  );

/** The model a discovery index row belongs to, which the index stamps on it. */
const translationModelOfDiscoveryRow = (row: SluggedRow): string => String(row.translationModel);

/** `breedIds` of a discovery index row, which the index query always prefetches. */
const prefetchedBreedIds = (row: LocalizedRow): number[] =>
  Array.isArray(row.breedIds) ? (row.breedIds as number[]) : [];

/**
 * `breeds` / `breedIds` of a type whose list query prefetches both (see listMasters);
 * a row from a single lookup has neither and loads them here.
 */
const breedListResolvers = (
  loadBreeds: (context: Context, slug: string, locale: LocaleCode) => unknown,
  loadBreedIds: (context: Context, slug: string) => Promise<number[]>,
) => ({
  breeds: (row: SluggedRow, args: LocaleArgs, context: Context) => {
    const locale = localeOf(row, args, context);
    return resolveBreedsField(row, locale, () => loadBreeds(context, row.slug, locale));
  },
  breedIds: (row: SluggedRow, _args: unknown, context: Context) =>
    Array.isArray(row.breedIds) ? (row.breedIds as number[]) : loadBreedIds(context, row.slug),
});

/** `breeds` / `breedIds` of a type joined to Breed through a join table. */
const manyToManyBreedListResolvers = (singular: BreedManyToManySingular) =>
  breedListResolvers(
    (context, slug, locale) => resolveManyToManyToBreed(context, singular, slug, locale),
    (context, slug) => resolveManyToManyToBreedIds(context, singular, slug),
  );

/** A coat color's codes, kept in one column separated by spaces. */
const hexCodesOf = (row: LocalizedRow): string[] =>
  typeof row.hexCodes === "string" && row.hexCodes ? row.hexCodes.split(" ") : [];

const swatchResolvers = {
  hexCode: (row: LocalizedRow) => hexCodesOf(row)[0] ?? null,
  hexCodes: hexCodesOf,
};

const buildMasterResolvers = (master: Master) => {
  if (isMasterOfKind(master, "kennelClubGroup")) {
    const { foreignKey } = master.relation;
    return {
      ...sharedTranslationResolvers(() => translationModelOf(master.singular)),
      breeds: (row: SluggedRow, args: LocaleArgs, context: Context) =>
        resolveBreedsByForeignKey(context, foreignKey, row.slug, localeOf(row, args, context)),
    };
  }
  if (isMasterOfKind(master, "foreignKey")) {
    const { foreignKey } = master.relation;
    return {
      ...sharedTranslationResolvers(() => translationModelOf(master.singular), "reading" in master),
      ...breedListResolvers(
        (context, slug, locale) => resolveBreedsByForeignKey(context, foreignKey, slug, locale),
        (context, slug) => resolveBreedIdsByForeignKey(context, foreignKey, slug),
      ),
    };
  }
  return {
    ...sharedTranslationResolvers(() => translationModelOf(master.singular), "reading" in master),
    ...manyToManyBreedListResolvers(master.singular),
  };
};

/** A tree's `breedIds` can also gather the breeds of the rows below (`includeDescendants`). */
const buildTreeAwareResolvers = (master: Master) => {
  const base = buildMasterResolvers(master);
  if (!("hierarchical" in master) || master.relation.kind !== "foreignKey" || !("breedIds" in base))
    return base;
  const { foreignKey } = master.relation;
  return {
    ...base,
    breedIds: (row: SluggedRow, args: { includeDescendants?: boolean }, context: Context) =>
      args.includeDescendants
        ? resolveDescendantBreedIds(context, context.prisma, master.plural, foreignKey, row.id)
        : base.breedIds(row, args, context),
  };
};

export const resolvers = {
  Query: {
    locales: () => LOCALES,
    breedsDiscoveryIndex: (
      _: unknown,
      args: BreedsDiscoveryIndexArgs,
      context: Context,
      info: GraphQLResolveInfo,
    ) =>
      loadBreedsDiscoveryIndex(
        context.prisma,
        localeArgument(args, context),
        args.filter,
        selectedFieldNames(info, ["breeds"]),
      ),
    breeds: (_: unknown, args: BreedArgs, context: Context, info: GraphQLResolveInfo) =>
      listBreeds(
        context.prisma,
        localeArgument(args, context),
        args.sort,
        args.filter,
        selectedFieldNames(info),
      ),
    breed: (_: unknown, args: IdArgs, context: Context) =>
      getBreed(context.prisma, args, localeArgument(args, context)),
    diseases: (_: unknown, args: LocaleArgs, context: Context) =>
      listDiseases(context.prisma, localeArgument(args, context)),
    disease: (_: unknown, args: IdArgs, context: Context) =>
      getDisease(context.prisma, args, localeArgument(args, context)),
    kennelClubList: (_: unknown, args: LocaleArgs, context: Context) =>
      listKennelClubs(context.prisma, localeArgument(args, context)),
    kennelClub: (_: unknown, args: IdArgs, context: Context) =>
      getKennelClub(context.prisma, args, localeArgument(args, context)),
    ...Object.fromEntries(
      MASTERS.flatMap((master) => [
        [
          master.plural,
          (_: unknown, args: LocaleArgs, context: Context) =>
            listMasters(context.prisma, master.plural, localeArgument(args, context)),
        ],
        [
          master.singular,
          (_: unknown, args: IdArgs, context: Context) =>
            getMaster(context.prisma, master.plural, args, localeArgument(args, context)),
        ],
      ]),
    ),
  },
  Breed: {
    ...Object.fromEntries(["name", ...BREED_TEXT_FIELDS].map((field) => [field, breedText(field)])),
    reading: breedTranslationColumn("reading"),
    sortOrder: breedTranslationColumn("sortOrder"),
    indexHeading: breedTranslationColumn("indexHeading"),
    translations: (
      row: SluggedRow,
      args: LocalesArgs,
      context: Context,
      info: GraphQLResolveInfo,
    ) => {
      const columns = [...selectedFieldNames(info)].filter((field) =>
        BREED_TRANSLATION_COLUMNS.has(field),
      );
      return Promise.all(
        localesArgument(args, context).map(async (locale) => ({
          ...(await loadBreedTranslation(context, row.slug, locale, columns)),
          locale,
        })),
      );
    },
    ...Object.fromEntries(
      Object.entries(PLURAL_BY_BREED_MANY_TO_MANY_SINGULAR).map(([singular, plural]) => [
        plural,
        (row: SluggedRow, args: LocaleArgs, context: Context) => {
          const locale = localeOf(row, args, context);
          if (Array.isArray(row[plural]))
            return toConnection(withLocale(row[plural] as LocalizedRow[], locale));
          return resolveManyToManyFromBreed(
            context,
            singular as BreedManyToManySingular,
            row.slug,
            locale,
          );
        },
      ]),
    ),
    // Media and aliases carry the breed's locale, and media the breed, for their texts.
    media: async (row: SluggedRow, _args: unknown, context: Context) => {
      const media = Array.isArray(row.media)
        ? (row.media as { order: number }[]).slice().sort((a, b) => a.order - b.order)
        : await resolveBreedChildren(context, "breedMedia", row.slug);
      return media.map((item) => ({ ...item, locale: row.locale, breed: row }));
    },
    aliases: async (row: SluggedRow, _args: unknown, context: Context) => {
      const aliases = Array.isArray(row.aliases)
        ? (row.aliases as LocalizedRow[])
        : await resolveBreedChildren(context, "breedAlias", row.slug);
      return aliases.map((alias) => ({ ...alias, locale: row.locale }));
    },
    ...Object.fromEntries(
      BREED_SINGLE_RELATIONS.map((relation) => [
        relation.singular,
        async (row: LocalizedRow, _args: LocaleArgs, context: Context) => {
          if (row[relation.singular])
            return { ...(row[relation.singular] as LocalizedRow), locale: row.locale };
          const foreignKeyValue = row[relation.foreignKey] as string | null | undefined;
          if (!foreignKeyValue) return null;
          return getRelatedMaster(
            context,
            relation.master,
            foreignKeyValue,
            row.locale ?? FALLBACK_LOCALE,
          );
        },
      ]),
    ),
  },
  BreedMedia: {
    // The alt text is the breed's name: the seed has only ever written the name into it.
    alt: (media: LocalizedRow, _args: unknown, context: Context) =>
      breedText("name")(media.breed as SluggedRow, undefined, context),
  },
  BreedAlias: {
    name: (alias: LocalizedRow, _args: unknown, context: Context) =>
      aliasNameOf(context, alias.id, alias.locale ?? FALLBACK_LOCALE),
  },
  BreedsDiscoveryAttribute: {
    name: sharedTranslationResolvers(translationModelOfDiscoveryRow).name,
    description: sharedTranslationResolvers(translationModelOfDiscoveryRow).description,
    breedIds: prefetchedBreedIds,
  },
  BreedsDiscoveryKennelClub: {
    name: sharedTranslationResolvers(translationModelOfDiscoveryRow).name,
    breedIds: prefetchedBreedIds,
  },
  ...Object.fromEntries(
    MASTERS.map((master) => [
      master.typeName,
      { ...buildTreeAwareResolvers(master), ...("swatch" in master ? swatchResolvers : {}) },
    ]),
  ),
  KennelClub: {
    ...sharedTranslationResolvers(() => translationModelOf("kennelClub")),
    country: (row: LocalizedRow, args: LocaleArgs, context: Context) => {
      const country = row.country as LocalizedRow | null | undefined;
      return country ? { ...country, locale: localeOf(row, args, context) } : null;
    },
  },
  Disease: {
    ...translatedRowResolvers<DiseaseTranslationRow>(
      (context, row, locale) => diseaseTranslationOf(context, row.slug, locale),
      { reading: true, extraColumns: ["sourceUrl", "sourceTitle", "sourceSiteName"] },
    ),
    ...manyToManyBreedListResolvers("disease"),
  },
};
