/**
 * Kennel clubs, their groups (a tree per club) and the recognitions that file breeds in them.
 * A group's key is its club and its slug: two clubs can have groups of the same slug.
 */
import type { RECOGNITION_STATUSES } from "../data/schema";
import { attributeKindByName } from "../registry/attributes";
import { LOCALES, type LocaleCode } from "../registry/locales";
import {
  attributeView,
  breedSlugsOf,
  commonResolvers,
  type EntryView,
  kindIndex,
} from "./attributes";
import type { BreedView } from "./breed";
import { groupKey } from "./breedLinks";
import { type BreedConnectionArgs, breedConnection } from "./breedList";
import type { GraphqlContext } from "./context";
import { enumNameOf, enumResolver } from "./enums";
import { encodeId } from "./ids";
import {
  BREED_CONNECTION_ARGUMENTS,
  LOCALE_ARGUMENT,
  type NodeLoader,
  type SchemaModule,
} from "./module";
import type { KennelClubEntry, KennelClubGroupEntry, Reference } from "./reference";
import { descendantsOf } from "./tree";

const CLUB_TYPE = "KennelClub";
const GROUP_TYPE = "KennelClubGroup";

const STATUSES = [
  "recognized",
  "provisional",
  "foundation-stock",
  "miscellaneous",
] as const satisfies typeof RECOGNITION_STATUSES;

const STATUS_DESCRIPTIONS: Record<(typeof STATUSES)[number], string> = {
  recognized: "The club fully recognizes the breed.",
  provisional: "The club recognizes the breed provisionally, on the way to full recognition.",
  "foundation-stock":
    "The club records the breed in its foundation stock (AKC's Foundation Stock Service), before any recognition.",
  miscellaneous:
    "The club admits the breed to its miscellaneous class, the last step before full recognition.",
};

const COUNTRY_KIND = attributeKindByName("countries");

const kennelClubTypeDefs = /* GraphQL */ `
  "A kennel club, which recognizes breeds and files them in its groups."
  type KennelClub implements Node {
    "An opaque global id, which \`node\` takes, made from the type and the slug: it stays the same across data releases unless the slug changes."
    id: ID!
    "The key of the club in the data and in URLs."
    slug: String!
    "The club's abbreviation, such as FCI or AKC."
    abbreviation: String!
    "The club's name in the language asked for, or the English one where it has none (see \`isFallback\`)."
    name: String!
    "The languages the club has its own name in. In any other language it returns the English name."
    translatedLocales: [Locale!]!
    "True when the name returned is the English one, because the club has none in the language asked for."
    isFallback: Boolean!
    "The club's name in each language named, in that order, or in every language when none is named."
    translations("The languages to return, in the order to return them." locales: [Locale!]): [KennelClubTranslation!]!
    "The country the club belongs to, or null for an international club such as FCI."
    country: Country
    "The club's website, or null when the data does not have it."
    websiteUrl: URL
    "The club's top-level groups, in the order of its data file. Each lists the groups below it in \`children\`."
    groups: [KennelClubGroup!]!
    "How many breeds the club recognizes, at any status and filed in a group or not."
    breedCount: Int!
    "The ids of the breeds the club recognizes, at any status and filed in a group or not, in slug order."
    breedIds: [ID!]!
    "The breeds the club recognizes, at any status and filed in a group or not, a page at a time, in the language asked for."
    breeds(${BREED_CONNECTION_ARGUMENTS}): BreedConnection!
  }

  "The name of a kennel club in one language."
  type KennelClubTranslation {
    "The language of the name."
    locale: Locale!
    "True when the club has no name in this language and this is the English one."
    isFallback: Boolean!
    "The club's name in this language."
    name: String!
  }

  "A group, section or class a kennel club files breeds in. Groups can hold groups."
  type KennelClubGroup implements Node {
    "An opaque global id, which \`node\` takes, made from the type, the club and the group's slug: it stays the same across data releases unless a slug changes."
    id: ID!
    "The key of the group within its club. Another club can have a group of the same slug."
    slug: String!
    "The group's name in the language asked for, or the English one where it has none (see \`isFallback\`)."
    name: String!
    "What the group holds, or null when the data does not describe it."
    description: String
    "The place of the group in its club's data file, from 0. Lists of groups come in this order."
    position: Int!
    "The club the group belongs to."
    kennelClub: KennelClub!
    "The group one level up, or null for a top-level group."
    parent: KennelClubGroup
    "The groups one level down, in the order of the club's data file."
    children: [KennelClubGroup!]!
    "How many breeds the club files in this group or in any group below it."
    breedCount: Int!
    "The ids of the breeds the club files in this group or in any group below it, in slug order."
    breedIds: [ID!]!
    "The breeds the club files in this group or in any group below it, a page at a time, in the language asked for."
    breeds(${BREED_CONNECTION_ARGUMENTS}): BreedConnection!
    "The languages the group has its own texts in. In any other language it returns the English texts."
    translatedLocales: [Locale!]!
    "True when the texts returned are the English ones, because the group has none in the language asked for."
    isFallback: Boolean!
    "The group's texts in each language named, in that order, or in every language when none is named."
    translations("The languages to return, in the order to return them." locales: [Locale!]): [KennelClubGroupTranslation!]!
  }

  "The texts of a kennel club group in one language."
  type KennelClubGroupTranslation {
    "The language of these texts."
    locale: Locale!
    "True when the group has no texts in this language and these are the English ones."
    isFallback: Boolean!
    "The group's name in this language."
    name: String!
    "What the group holds, in this language, or null when the data does not describe it."
    description: String
  }

  "How far a kennel club has recognized a breed."
  enum RecognitionStatus {
    ${STATUSES.map((status) => `"${STATUS_DESCRIPTIONS[status]}" ${enumNameOf(status)}`).join("\n    ")}
  }

  "A breed's place in one kennel club."
  type BreedRecognition {
    "The club."
    kennelClub: KennelClub!
    "The group the club files the breed in, or null when it files the breed in none."
    group: KennelClubGroup
    "How far the club has recognized the breed."
    status: RecognitionStatus!
    "The number of the club's breed standard, such as FCI's \\"257\\" or \\"097a\\". Breeds can share one. Null when the club numbers none."
    standardNumber: String
  }

  extend type Breed {
    "The breed's recognitions, one per club, in the order of the clubs' data file."
    recognitions(
      "The slugs of the clubs to return the recognitions of. By default, every club."
      kennelClubs: [String!]
    ): [BreedRecognition!]!
  }

  extend type Query {
    "Every kennel club, in the order of the data file."
    kennelClubs(${LOCALE_ARGUMENT}): [KennelClub!]!
    "The kennel club with this slug, or null when there is none."
    kennelClub("The slug of the club." slug: String!, ${LOCALE_ARGUMENT}): KennelClub
    "The group, section or class of this club with this slug, at any depth, or null when the club has none."
    kennelClubGroup(
      "The slug of the club."
      kennelClub: String!
      "The slug of the group within the club."
      slug: String!
      ${LOCALE_ARGUMENT}
    ): KennelClubGroup
  }
`;

type ClubView = EntryView<KennelClubEntry>;
type GroupView = EntryView<KennelClubGroupEntry>;

const clubView = (entry: KennelClubEntry, reference: Reference): ClubView => ({
  typeName: CLUB_TYPE,
  entry,
  reference,
});

const groupView = (entry: KennelClubGroupEntry, reference: Reference): GroupView => ({
  typeName: GROUP_TYPE,
  entry,
  reference,
});

const clubGroups = async (reference: Reference, kennelClubSlug: string) =>
  (await reference.kennelClubGroups()).get(kennelClubSlug);

const findGroup = async (reference: Reference, kennelClubSlug: string, slug: string) =>
  (await clubGroups(reference, kennelClubSlug))?.bySlug.get(slug);

const findClub = async (reference: Reference, slug: string): Promise<ClubView | null> => {
  const entry = (await reference.kennelClubs()).bySlug.get(slug);
  return entry ? clubView(entry, reference) : null;
};

const groupCommon = commonResolvers<KennelClubGroupEntry>({
  entryIn: ({ entry }, locale, { reader }) =>
    findGroup(reader.reference(locale), entry.kennelClubSlug, entry.slug),
  breedSlugs: async ({ entry, reference }, _includeDescendants, { reader }) => {
    const [breeds, groups] = await Promise.all([
      reader.groupBreeds(),
      clubGroups(reference, entry.kennelClubSlug),
    ]);
    const below = descendantsOf(groups?.childrenOf ?? new Map(), entry.slug).map((child) =>
      groupKey(child.kennelClubSlug, child.slug),
    );
    return breedSlugsOf(groupKey(entry.kennelClubSlug, entry.slug), breeds, below);
  },
});

// Groups have no readings, and their id holds the club as well as the slug.
const { reading: _reading, indexHeading: _indexHeading, ...groupShared } = groupCommon;

const groupResolvers = {
  ...groupShared,
  id: ({ entry }: GroupView) => encodeId(GROUP_TYPE, [entry.kennelClubSlug, entry.slug]),
  position: ({ entry }: GroupView) => entry.position,
  kennelClub: async ({ entry, reference }: GroupView) => {
    const club = await findClub(reference, entry.kennelClubSlug);
    if (!club) throw new Error(`Group ${entry.slug} has no club ${entry.kennelClubSlug}`);
    return club;
  },
  parent: async ({ entry, reference }: GroupView) => {
    if (entry.parentSlug === null) return null;
    const parent = await findGroup(reference, entry.kennelClubSlug, entry.parentSlug);
    return parent ? groupView(parent, reference) : null;
  },
  children: async ({ entry, reference }: GroupView) =>
    ((await clubGroups(reference, entry.kennelClubSlug))?.childrenOf.get(entry.slug) ?? []).map(
      (child) => groupView(child, reference),
    ),
};

const clubBreedSlugs = async ({ entry }: ClubView, { reader }: GraphqlContext) =>
  (await reader.recognitionBreeds()).byClub.get(entry.slug) ?? [];

const clubResolvers = {
  id: ({ entry }: ClubView) => encodeId(CLUB_TYPE, entry.slug),
  slug: ({ entry }: ClubView) => entry.slug,
  abbreviation: ({ entry }: ClubView) => entry.abbreviation,
  name: ({ entry }: ClubView) => entry.name,
  isFallback: ({ entry }: ClubView) => entry.isFallback,
  translatedLocales: async ({ entry }: ClubView, _args: unknown, { reader }: GraphqlContext) => {
    const entries = await Promise.all(
      LOCALES.map(async ({ code }) =>
        (await reader.reference(code).kennelClubs()).bySlug.get(entry.slug),
      ),
    );
    return LOCALES.filter((_locale, index) => entries[index]?.isFallback === false).map(
      ({ code }) => code,
    );
  },
  translations: async (
    { entry }: ClubView,
    { locales }: { locales?: readonly LocaleCode[] | null },
    { reader }: GraphqlContext,
  ) => {
    const wanted = [...new Set(locales ?? LOCALES.map(({ code }) => code))];
    const entries = await Promise.all(
      wanted.map(async (code) =>
        (await reader.reference(code).kennelClubs()).bySlug.get(entry.slug),
      ),
    );
    return wanted.flatMap((locale, index) => {
      const translated = entries[index];
      return translated
        ? [{ locale, isFallback: translated.isFallback, name: translated.name }]
        : [];
    });
  },
  breedIds: async (view: ClubView, _args: unknown, context: GraphqlContext) =>
    (await clubBreedSlugs(view, context)).map((slug) => encodeId("Breed", slug)),
  breedCount: async (view: ClubView, _args: unknown, context: GraphqlContext) =>
    (await clubBreedSlugs(view, context)).length,
  websiteUrl: ({ entry }: ClubView) => entry.websiteUrl,
  country: async ({ entry, reference }: ClubView) => {
    if (entry.countrySlug === null) return null;
    const country = (await kindIndex(reference, "countries")).bySlug.get(entry.countrySlug);
    return country ? attributeView(COUNTRY_KIND, country, reference) : null;
  },
  breeds: async (view: ClubView, args: BreedConnectionArgs, context: GraphqlContext) =>
    breedConnection(context, view.reference, { slugs: await clubBreedSlugs(view, context) }, args),
  groups: async ({ entry, reference }: ClubView) =>
    ((await clubGroups(reference, entry.slug))?.topLevel ?? []).map((group) =>
      groupView(group, reference),
    ),
};

const recognitions = async (
  view: BreedView,
  { kennelClubs }: { kennelClubs?: readonly string[] | null },
) => {
  let rows = (await view.rows.recognitions()).get(view.breed.slug) ?? [];
  if (kennelClubs) rows = rows.filter((row) => kennelClubs.includes(row.kennelClubSlug));
  if (rows.length === 0) return [];
  const [clubs, groups] = await Promise.all([
    view.reference.kennelClubs(),
    view.reference.kennelClubGroups(),
  ]);
  return rows
    .flatMap((row) => {
      const club = clubs.bySlug.get(row.kennelClubSlug);
      if (!club) return [];
      const group =
        row.groupSlug === null ? undefined : groups.get(club.slug)?.bySlug.get(row.groupSlug);
      return [
        {
          kennelClub: clubView(club, view.reference),
          group: group ? groupView(group, view.reference) : null,
          status: row.status,
          standardNumber: row.standardNumber,
        },
      ];
    })
    .sort((left, right) => left.kennelClub.entry.position - right.kennelClub.entry.position);
};

const clubNodeLoader: NodeLoader = async (key, locale, { reader }) => {
  const [slug] = key;
  if (key.length !== 1 || slug === undefined) return null;
  return findClub(reader.reference(locale), slug);
};

const groupNodeLoader: NodeLoader = async (key, locale, { reader }) => {
  const [kennelClubSlug, slug] = key;
  if (key.length !== 2 || kennelClubSlug === undefined || slug === undefined) return null;
  const reference = reader.reference(locale);
  const entry = await findGroup(reference, kennelClubSlug, slug);
  return entry ? groupView(entry, reference) : null;
};

type RootArgs = { locale: LocaleCode; slug?: string; kennelClub?: string };

export const kennelClubsModule: SchemaModule = {
  typeDefs: kennelClubTypeDefs,
  resolvers: {
    KennelClub: clubResolvers,
    KennelClubGroup: groupResolvers,
    RecognitionStatus: enumResolver(STATUSES),
    Breed: { recognitions },
    Query: {
      kennelClubs: async (_root: unknown, { locale }: RootArgs, { reader }: GraphqlContext) => {
        const reference = reader.reference(locale);
        return (await reference.kennelClubs()).values.map((entry) => clubView(entry, reference));
      },
      kennelClub: (_root: unknown, { locale, slug }: RootArgs, { reader }: GraphqlContext) =>
        findClub(reader.reference(locale), slug ?? ""),
      kennelClubGroup: async (
        _root: unknown,
        { locale, kennelClub, slug }: RootArgs,
        { reader }: GraphqlContext,
      ) => {
        const reference = reader.reference(locale);
        const entry = await findGroup(reference, kennelClub ?? "", slug ?? "");
        return entry ? groupView(entry, reference) : null;
      },
    },
  },
  nodeLoaders: { [CLUB_TYPE]: clubNodeLoader, [GROUP_TYPE]: groupNodeLoader },
};
