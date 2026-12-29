/**
 * The breed list: the root `breeds` connection with its search, filter and order, and the
 * connection every attribute value, disease, kennel club and group lists its breeds with.
 *
 * Everything is worked out in memory. A language's list keys (breedListSql.ts) and the breeds
 * of every value (breedLinks.ts) are read whole, once per request or, on the Worker, once per
 * isolate; a filter is the intersection of those breed lists, a search is a substring test of
 * the keys, and a page is a slice of the ordered list. Only the page's own rows are then read
 * (breedRows.ts), with a fixed number of statements, however large the filter or the page.
 */

import {
  type CollationKey,
  collationComparator,
  collationKeyOf,
  matchesSearch,
  type SearchText,
  searchTermOf,
  searchTextOf,
} from "../collation";
import { type AttributeKindName, attributeKindByName, BREED_FIELDS } from "../registry/attributes";
import { LOCALES, type LocaleCode } from "../registry/locales";
import { attributeKey, type BreedSlugsByValue, groupKey } from "./breedLinks";
import { type BreedListRow, readBreedList } from "./breedListSql";
import { type BreedRow, type BreedView, breedUpdatedAt, breedView } from "./breedRows";
import type { GraphqlContext } from "./context";
import { fromBase64Url, toBase64Url } from "./ids";
import { BREED_CONNECTION_ARGUMENTS, LOCALE_ARGUMENT, type SchemaModule } from "./module";
import type { Reference } from "./reference";
import { descendantsOf } from "./tree";
import { frozenMap } from "./valueCache";

/** The most breeds one page returns, and the page size when none is asked for. */
export const MAX_PAGE_SIZE = 2000;
export const DEFAULT_PAGE_SIZE = 100;

/** A breed as the list orders, filters and searches it in one language. */
export type BreedListEntry = Readonly<{
  breed: BreedRow;
  /** What the language's order compares: the same key the seed numbers sortOrder by. */
  nameKey: CollationKey;
  /** What Breed.updatedAt returns in the language. */
  updatedAt: string;
  isHumanReviewed: boolean;
  /** The names a search matches, as a search compares them (searchTextOf). */
  searchTexts: readonly SearchText[];
}>;

/** Every breed in one language, in both orders. */
export type BreedListIndex = Readonly<{
  /** In the language's order (by nameKey, then slug). */
  byName: readonly BreedListEntry[];
  /** By updatedAt, then slug. */
  byUpdatedAt: readonly BreedListEntry[];
  bySlug: ReadonlyMap<string, BreedListEntry>;
}>;

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

const entryOf = (locale: LocaleCode, row: BreedListRow): BreedListEntry => {
  const texts = [row.name, row.reading, row.englishName, ...row.alternativeNames];
  return Object.freeze({
    breed: Object.freeze(row.breed),
    nameKey: Object.freeze(collationKeyOf(locale, row)),
    updatedAt: breedUpdatedAt(row.breed, { updatedAt: row.textUpdatedAt }),
    isHumanReviewed: row.isHumanReviewed,
    searchTexts: Object.freeze(
      [...new Set(texts.filter((text) => text !== null))].map((text) =>
        Object.freeze(searchTextOf(text)),
      ),
    ),
  });
};

/**
 * The list keys of every breed in `locale`, ordered both ways. Frozen: the value cache hands
 * the same index to every later request.
 */
export const loadBreedList = async (
  prisma: GraphqlContext["prisma"],
  locale: LocaleCode,
): Promise<BreedListIndex> => {
  const compareNames = collationComparator(locale);
  const byName = (await readBreedList(prisma, locale))
    .map((row) => entryOf(locale, row))
    .sort(
      (left, right) =>
        compareNames(left.nameKey, right.nameKey) || compareText(left.breed.slug, right.breed.slug),
    );
  const byUpdatedAt = [...byName].sort(
    (left, right) =>
      compareText(left.updatedAt, right.updatedAt) ||
      compareText(left.breed.slug, right.breed.slug),
  );
  return Object.freeze({
    byName: Object.freeze(byName),
    byUpdatedAt: Object.freeze(byUpdatedAt),
    bySlug: frozenMap(byName.map((entry) => [entry.breed.slug, entry])),
  });
};

// --- Filter ---------------------------------------------------------------------------------

const camelCase = (kind: string) =>
  kind.replace(/-(.)/g, (_match, letter: string) => letter.toUpperCase());

/** One filter key per field that lists a kind's breeds, named like the kind's root list. */
const ATTRIBUTE_FILTERS = BREED_FIELDS.filter((field) => field.listsBreeds).map((field) => ({
  key: camelCase(field.kind),
  field: field.field,
  cardinality: field.cardinality,
  kindName: field.kind as AttributeKindName,
  kind: attributeKindByName(field.kind),
}));

/**
 * The tree kinds whose filter can leave out the values below; the others always include them,
 * as their value's own `breeds` does by default.
 */
const DESCENDANT_FLAGS: Partial<Record<AttributeKindName, string>> = {
  countries: "includeDescendantCountries",
};

type KennelClubGroupKey = { kennelClub: string; slug: string };

/** BreedFilter as resolvers receive it. */
type BreedFilter = Readonly<
  Record<string, readonly string[] | boolean | KennelClubGroupKey | null | undefined> & {
    diseases?: readonly string[] | null;
    recognizedBy?: readonly string[] | null;
    kennelClubGroup?: KennelClubGroupKey | null;
    isHumanReviewed?: boolean | null;
  }
>;

const filterTypeDefs = /* GraphQL */ `
  """
  Which breeds to return. A breed must match every key given, and any of the slugs a key
  lists. A key that is left out, null or an empty list does not narrow the breeds. A slug that
  is not a value matches no breed; \`unknown\` is a value like any other.
  """
  input BreedFilter {
    ${ATTRIBUTE_FILTERS.map(({ key, field, cardinality, kind }) => {
      const flag = DESCENDANT_FLAGS[kind.kind as AttributeKindName];
      const below = !kind.isTree
        ? ""
        : flag
          ? ` With \`${flag}\`, the values below each one count too.`
          : " The values below each one count too.";
      const flagField = flag
        ? `
    "Whether a breed of a value below a listed ${kind.typeName} matches \`${key}\` too."
    ${flag}: Boolean = true`
        : "";
      return `
    "Breeds whose \`${field}\` ${cardinality === "one" ? "is" : "includes"} one of these ${kind.typeName} values, by slug.${below}"
    ${key}: [String!]${flagField}`;
    }).join("")}
    "Breeds prone to any of these diseases, by slug."
    diseases: [String!]
    "Breeds that any of these kennel clubs recognizes, by club slug."
    recognizedBy: [String!]
    "Breeds that a kennel club files in this group or in any group below it."
    kennelClubGroup: KennelClubGroupKey
    "Breeds whose texts in the language asked for a person has (true) or has not (false) read."
    isHumanReviewed: Boolean
  }

  "A kennel club group, by its club and its slug (two clubs can have groups of the same slug)."
  input KennelClubGroupKey {
    "The slug of the club."
    kennelClub: String!
    "The slug of the group within the club."
    slug: String!
  }
`;

/** The breeds of any of `keys`. */
const unionOf = (breeds: BreedSlugsByValue, keys: readonly string[]): Set<string> => {
  const union = new Set<string>();
  for (const key of keys) for (const slug of breeds.get(key) ?? []) union.add(slug);
  return union;
};

/** The breeds a filter allows, or null when it allows every breed. */
const allowedBreeds = async (
  filter: BreedFilter,
  reference: Reference,
  { reader }: GraphqlContext,
): Promise<Set<string> | null> => {
  const sets: Set<string>[] = [];
  for (const { key, kind, kindName } of ATTRIBUTE_FILTERS) {
    const slugs = filter[key] as readonly string[] | null | undefined;
    if (!slugs || slugs.length === 0) continue;
    const flag = DESCENDANT_FLAGS[kindName];
    const withBelow = kind.isTree && (flag === undefined || filter[flag] !== false);
    const index = withBelow ? (await reference.attributes()).get(kindName) : undefined;
    const keys = slugs.flatMap((slug) => [
      attributeKey(kindName, slug),
      ...(index
        ? descendantsOf(index.childrenOf, slug).map((child) => attributeKey(child.kind, child.slug))
        : []),
    ]);
    sets.push(unionOf(await reader.attributeBreeds(), keys));
  }
  if (filter.diseases && filter.diseases.length > 0)
    sets.push(unionOf(await reader.diseaseBreeds(), filter.diseases));
  if (filter.recognizedBy && filter.recognizedBy.length > 0)
    sets.push(unionOf((await reader.recognitionBreeds()).byClub, filter.recognizedBy));
  if (filter.kennelClubGroup) {
    const { kennelClub, slug } = filter.kennelClubGroup;
    const [groups, { byGroup }] = await Promise.all([
      reference.kennelClubGroups(),
      reader.recognitionBreeds(),
    ]);
    const club = groups.get(kennelClub);
    const keys = club?.bySlug.has(slug)
      ? [slug, ...descendantsOf(club.childrenOf, slug).map((child) => child.slug)].map((group) =>
          groupKey(kennelClub, group),
        )
      : [];
    sets.push(unionOf(byGroup, keys));
  }
  if (sets.length === 0) return null;
  const [smallest, ...others] = sets.sort((left, right) => left.size - right.size);
  return new Set([...(smallest ?? [])].filter((slug) => others.every((set) => set.has(slug))));
};

// --- Cursors --------------------------------------------------------------------------------

const ORDER_FIELDS = ["NAME", "UPDATED_AT"] as const;
const DIRECTIONS = ["ASC", "DESC"] as const;
type OrderField = (typeof ORDER_FIELDS)[number];
type Direction = (typeof DIRECTIONS)[number];
type BreedOrder = { field: OrderField; direction: Direction };

/**
 * Where a breed stands in an order: for NAME its collation key, for UPDATED_AT its date, then
 * its slug.
 */
type Position = { value: CollationKey | string; slug: string };

/**
 * What a cursor holds: the order and language it was made for and the breed's position in
 * it. The position, not an offset or a row number, so that a cursor still points between the
 * same breeds after the data is reloaded, even when its own breed is gone.
 */
type Cursor = Readonly<{ order: BreedOrder; locale: LocaleCode; position: Position }>;

const isLocale = (value: unknown): value is LocaleCode =>
  LOCALES.some((locale) => locale.code === value);

/**
 * A NAME cursor holds the key as written; the heading and folded key follow from it. Characters
 * past ASCII are written as JSON escapes, since base64 takes only one byte per character.
 */
const encodeCursor = ({ order, locale, position }: Cursor) =>
  toBase64Url(
    JSON.stringify([
      order.field,
      order.direction,
      locale,
      typeof position.value === "string" ? position.value : position.value.key,
      position.slug,
    ]).replace(
      /[\u0080-\uffff]/g,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
    ),
  );

const isDate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);

const decodeCursor = (text: string): Cursor | null => {
  const json = fromBase64Url(text);
  if (json === null) return null;
  let parts: unknown;
  try {
    parts = JSON.parse(json);
  } catch {
    return null;
  }
  if (!Array.isArray(parts) || parts.length !== 5) return null;
  const [field, direction, locale, , slug]: unknown[] = parts;
  if (!ORDER_FIELDS.includes(field as OrderField)) return null;
  if (!DIRECTIONS.includes(direction as Direction)) return null;
  if (!isLocale(locale) || typeof slug !== "string" || slug === "") return null;
  let value: CollationKey | string;
  if (field === "NAME") {
    if (typeof parts[3] !== "string" || parts[3] === "") return null;
    value = collationKeyOf(locale, { name: parts[3], reading: null });
  } else {
    if (!isDate(parts[3])) return null;
    value = parts[3];
  }
  return {
    order: { field: field as OrderField, direction: direction as Direction },
    locale,
    position: { value, slug },
  };
};

const positionOf = (entry: BreedListEntry, field: OrderField): Position => ({
  value: field === "NAME" ? entry.nameKey : entry.updatedAt,
  slug: entry.breed.slug,
});

/** Compares positions of one order and language, as the list is ordered. */
const positionComparator = (locale: LocaleCode) => {
  const compareNames = collationComparator(locale);
  return (left: Position, right: Position) =>
    (typeof left.value === "string" || typeof right.value === "string"
      ? compareText(String(left.value), String(right.value))
      : compareNames(left.value, right.value)) || compareText(left.slug, right.slug);
};

// --- Connection -----------------------------------------------------------------------------

/** The arguments every `breeds` connection takes. */
export type BreedConnectionArgs = Readonly<{
  first?: number | null;
  after?: string | null;
  last?: number | null;
  before?: string | null;
  orderBy?: BreedOrder | null;
}>;

/** Which breeds a connection lists, before paging. */
export type BreedScope = Readonly<{
  /** The breeds of a value; every breed when left out. */
  slugs?: readonly string[] | undefined;
  filter?: BreedFilter | null | undefined;
  search?: string | null | undefined;
}>;

const badInput = (context: GraphqlContext, message: string) =>
  new context.GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } });

const checkSize = (context: GraphqlContext, name: string, size: number | null | undefined) => {
  if (size === null || size === undefined) return;
  if (size < 0 || size > MAX_PAGE_SIZE)
    throw badInput(context, `\`${name}\` must be from 0 to ${MAX_PAGE_SIZE}, not ${size}.`);
};

/**
 * The page of breeds `args` asks for out of `scope`, in the reference's language, as a Relay
 * connection.
 */
export const breedConnection = async (
  context: GraphqlContext,
  reference: Reference,
  scope: BreedScope,
  args: BreedConnectionArgs,
) => {
  const { first, last, after, before } = args;
  const order: BreedOrder = args.orderBy ?? { field: "NAME", direction: "ASC" };
  const { locale } = reference;
  if (first !== null && first !== undefined && last !== null && last !== undefined)
    throw badInput(context, "Pass `first` or `last`, not both.");
  checkSize(context, "first", first);
  checkSize(context, "last", last);
  const cursorOf = (name: string, text: string | null | undefined) => {
    if (text === null || text === undefined) return null;
    const cursor = decodeCursor(text);
    if (!cursor) throw badInput(context, `\`${name}\` is not a cursor this API made.`);
    if (
      cursor.order.field !== order.field ||
      cursor.order.direction !== order.direction ||
      cursor.locale !== locale
    )
      throw badInput(
        context,
        `\`${name}\` was made for another order or language; use it with the orderBy and locale it came from.`,
      );
    return cursor;
  };
  const afterCursor = cursorOf("after", after);
  const beforeCursor = cursorOf("before", before);

  const [index, allowed] = await Promise.all([
    context.reader.breedList(locale),
    scope.filter ? allowedBreeds(scope.filter, reference, context) : null,
  ]);
  const inScope = scope.slugs ? new Set(scope.slugs) : null;
  const term = searchTermOf(scope.search ?? "");
  const wantsReviewed = scope.filter?.isHumanReviewed;
  const ascending = order.field === "NAME" ? index.byName : index.byUpdatedAt;
  const matched = ascending.filter(
    (entry) =>
      (inScope === null || inScope.has(entry.breed.slug)) &&
      (allowed === null || allowed.has(entry.breed.slug)) &&
      (wantsReviewed === null ||
        wantsReviewed === undefined ||
        entry.isHumanReviewed === wantsReviewed) &&
      (term === null || entry.searchTexts.some((text) => matchesSearch(text, term))),
  );
  if (order.direction === "DESC") matched.reverse();

  const sign = order.direction === "ASC" ? 1 : -1;
  const comparePositions = positionComparator(locale);
  const firstIndexWhere = (test: (position: Position) => boolean) => {
    const found = matched.findIndex((entry) => test(positionOf(entry, order.field)));
    return found === -1 ? matched.length : found;
  };
  let start = 0;
  let end = matched.length;
  if (afterCursor) {
    const { position } = afterCursor;
    start = firstIndexWhere((other) => sign * comparePositions(other, position) > 0);
  }
  if (beforeCursor) {
    const { position } = beforeCursor;
    end = Math.max(
      start,
      firstIndexWhere((other) => sign * comparePositions(other, position) >= 0),
    );
  }
  const size = first ?? (last === null || last === undefined ? DEFAULT_PAGE_SIZE : null);
  if (size !== null) end = Math.min(end, start + size);
  if (last !== null && last !== undefined) start = Math.max(start, end - last);

  const page = matched.slice(start, end);
  const cursorFor = (entry: BreedListEntry) =>
    encodeCursor({ order, locale, position: positionOf(entry, order.field) });
  // Built only when asked for: a document that asks a connection for its totalCount alone,
  // as one nested in every value of a page may, needs no breed views or cursors.
  let nodes: BreedView[] | undefined;
  const nodesOf = () => {
    if (!nodes) {
      const rows = context.reader.breedRows(page.map((entry) => entry.breed.slug));
      nodes = page.map((entry) => breedView(entry.breed, rows, reference));
    }
    return nodes;
  };
  const firstEntry = page[0];
  const lastEntry = page.at(-1);
  return {
    edges: () => {
      const views = nodesOf();
      return page.map((entry, place) => ({ node: views[place], cursor: cursorFor(entry) }));
    },
    nodes: nodesOf,
    pageInfo: {
      hasNextPage: end < matched.length,
      hasPreviousPage: start > 0,
      startCursor: firstEntry ? cursorFor(firstEntry) : null,
      endCursor: lastEntry ? cursorFor(lastEntry) : null,
    },
    totalCount: matched.length,
  };
};

// --- Schema ---------------------------------------------------------------------------------

const connectionTypeDefs = /* GraphQL */ `
  "Breeds a page at a time, as a Relay connection."
  type BreedConnection {
    "The breeds of the page with their cursors, in order."
    edges: [BreedEdge!]!
    "The breeds of the page, in the same order as \`edges\`."
    nodes: [Breed!]!
    "Whether there are breeds before and after the page, and the cursors at its ends."
    pageInfo: PageInfo!
    "How many breeds match the search and filter in all, on every page."
    totalCount: Int!
  }

  "A breed of a page and its cursor."
  type BreedEdge {
    "The breed."
    node: Breed!
    "An opaque cursor to pass as \`after\` or \`before\`, with the same orderBy and locale. It points to the same place after a data release."
    cursor: String!
  }

  "Where a page stands among all the breeds that match."
  type PageInfo {
    "True when breeds that match come after the page."
    hasNextPage: Boolean!
    "True when breeds that match come before the page."
    hasPreviousPage: Boolean!
    "The cursor of the first breed of the page, or null when the page is empty."
    startCursor: String
    "The cursor of the last breed of the page, or null when the page is empty."
    endCursor: String
  }

  "What to order breeds by."
  enum BreedOrderField {
    "The breed's name, in the alphabetical order of the language asked for (in Japanese, the order of the reading)."
    NAME
    "The date \`Breed.updatedAt\` returns in the language asked for; breeds of the same date by slug."
    UPDATED_AT
  }

  "Which way to order."
  enum OrderDirection {
    "From the first to the last: A to Z, oldest first."
    ASC
    "From the last to the first: Z to A, newest first. The exact reverse of ASC, ties included."
    DESC
  }

  "An order of breeds."
  input BreedOrder {
    "What to order by."
    field: BreedOrderField!
    "Which way to order."
    direction: OrderDirection! = ASC
  }

  ${filterTypeDefs}

  extend type Query {
    "Breeds a page at a time, searched, filtered and ordered."
    breeds(
      "Breeds whose name, reading or other names in the language asked for, or English name, contain this text. Both sides are compared folded: full-width and half-width forms alike, hiragana as katakana, Latin letters without accents and in any case (kana keep their voicing marks), with every run of spaces, punctuation and symbols as one space. The text matches as written that way, or without the spaces and marks from the start of a word, so ジャーマンシェパード finds ジャーマン・シェパード but españ does not find the end of Aqualate and the start of Spaniel. A mark at either end of the text stands for the end or start of a word, and marks alone for a break between words. Blank: no search."
      search: String
      "Which breeds to return."
      filter: BreedFilter
      ${BREED_CONNECTION_ARGUMENTS}
      ${LOCALE_ARGUMENT}
    ): BreedConnection!
  }
`;

type BreedsArgs = BreedConnectionArgs & {
  search?: string | null;
  filter?: BreedFilter | null;
  locale: LocaleCode;
};

export const breedListModule: SchemaModule = {
  typeDefs: connectionTypeDefs,
  resolvers: {
    Query: {
      breeds: (
        _root: unknown,
        { search, filter, locale, ...args }: BreedsArgs,
        context: GraphqlContext,
      ) => breedConnection(context, context.reader.reference(locale), { search, filter }, args),
    },
  },
  nodeLoaders: {},
};
