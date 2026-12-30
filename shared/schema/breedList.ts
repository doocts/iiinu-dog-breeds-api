/**
 * The breed list: the root `breeds` connection with its search, filter and order, and the
 * connection every attribute value, disease, kennel club and group lists its breeds with.
 *
 * Everything is worked out in the snapshot's memory (snapshot.ts). Each language's list is
 * built once, in every order and direction; a value's breeds are kept in each order once first
 * asked for, so its connection walks only its own breeds; a filter is the intersection of the
 * breeds of the values it names, and a search a substring test of the folded names. A page is a
 * slice found by binary search from its cursor, or counted from the start with `offset`.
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
import type { GraphqlContext } from "./context";
import { frozenList, frozenMap } from "./frozen";
import { fromBase64Url, toBase64Url } from "./ids";
import { BREED_CONNECTION_ARGUMENTS, LOCALE_ARGUMENT, type SchemaModule } from "./module";
import type { Reference } from "./reference";
import {
  type BreedRecord,
  type BreedScope,
  type BreedView,
  breedUpdatedAt,
  breedView,
  scopeKey,
} from "./snapshot";

/** The most breeds one page returns, and the page size when none is asked for. */
export const MAX_PAGE_SIZE = 2000;
export const DEFAULT_PAGE_SIZE = 100;

// --- Orders ---------------------------------------------------------------------------------

const ORDER_FIELDS = ["NAME", "UPDATED_AT", "HEIGHT", "WEIGHT"] as const;
const DIRECTIONS = ["ASC", "DESC"] as const;
type OrderField = (typeof ORDER_FIELDS)[number];
type Direction = (typeof DIRECTIONS)[number];
export type BreedOrder = Readonly<{ field: OrderField; direction: Direction }>;

/** An order as one string, to key what is kept per order. */
export const orderKey = (order: BreedOrder): string => `${order.field}:${order.direction}`;

/** The orders whose breeds without a value come last in both directions. */
const isSizeField = (field: OrderField) => field === "HEIGHT" || field === "WEIGHT";

/** A breed as the list orders and filters it in one language. */
export type BreedListEntry = Readonly<{
  record: BreedRecord;
  /** What the language's order compares: the same key buildRows numbers sortOrder by. */
  nameKey: CollationKey;
  /** What Breed.updatedAt returns in the language. */
  updatedAt: string;
  /** What HEIGHT and WEIGHT compare: the range's min, or its max when only that is known. */
  heightKey: number | null;
  weightKey: number | null;
  isHumanReviewed: boolean;
}>;

/**
 * What a search matches a breed by: every name, reading and other name it has in any language,
 * as a search compares them (searchTextOf). The same in every language asked for, since people
 * search for a breed by the name they know.
 */
export const searchTextsOf = (record: BreedRecord): readonly SearchText[] => {
  const names = new Set<string>();
  for (const text of record.translations.values()) {
    names.add(text.name);
    if (text.reading !== null) names.add(text.reading);
  }
  for (const { name } of record.alternativeNames) names.add(name);
  return frozenList([...names].map(searchTextOf));
};

/** Every breed in one language in one order, and each breed's place in it by slug. */
export type OrderedBreeds = Readonly<{
  entries: readonly BreedListEntry[];
  places: ReadonlyMap<string, number>;
}>;

/** Every breed in one language, in every order (by orderKey). */
export type BreedListIndex = Readonly<{ orders: ReadonlyMap<string, OrderedBreeds> }>;

/** The breeds of `index` in `order`. */
export const orderedBreeds = (index: BreedListIndex, order: BreedOrder): OrderedBreeds => {
  const ordered = index.orders.get(orderKey(order));
  // indexBreedList builds every order the enum has.
  if (!ordered) throw new Error(`The breed list has no order ${orderKey(order)}`);
  return ordered;
};

const compareText = (left: string, right: string) => (left < right ? -1 : left > right ? 1 : 0);

/**
 * Where a breed stands in an order. `primary` is what the order compares first: null for NAME,
 * the date for UPDATED_AT, the height or weight (null when unknown) for HEIGHT and WEIGHT.
 * `name` breaks ties of HEIGHT and WEIGHT and is the whole key of NAME; UPDATED_AT has none.
 * The slug comes last, so no two breeds stand in the same place.
 */
type Position = Readonly<{
  primary: string | number | null;
  name: CollationKey | null;
  slug: string;
}>;

const positionOf = (entry: BreedListEntry, field: OrderField): Position => {
  const slug = entry.record.breed.slug;
  switch (field) {
    case "NAME":
      return { primary: null, name: entry.nameKey, slug };
    case "UPDATED_AT":
      return { primary: entry.updatedAt, name: null, slug };
    case "HEIGHT":
      return { primary: entry.heightKey, name: entry.nameKey, slug };
    case "WEIGHT":
      return { primary: entry.weightKey, name: entry.nameKey, slug };
  }
};

const comparePrimary = (left: Position["primary"], right: Position["primary"]) =>
  typeof left === "number" && typeof right === "number"
    ? left - right
    : typeof left === "string" && typeof right === "string"
      ? compareText(left, right)
      : 0;

/**
 * Compares positions as `order` runs in `locale`. DESC is the mirror of ASC, ties included,
 * except that a breed without a height or weight comes last in both directions.
 */
const orderComparator = (order: BreedOrder, locale: LocaleCode) => {
  const compareNames = collationComparator(locale);
  const sign = order.direction === "ASC" ? 1 : -1;
  const unknownLast = isSizeField(order.field);
  return (left: Position, right: Position): number =>
    (unknownLast ? Number(left.primary === null) - Number(right.primary === null) : 0) ||
    sign *
      (comparePrimary(left.primary, right.primary) ||
        (left.name && right.name ? compareNames(left.name, right.name) : 0) ||
        compareText(left.slug, right.slug));
};

/** The key HEIGHT or WEIGHT orders a range by. */
const sizeKeyOf = (min: number | null, max: number | null) => min ?? max;

const entryOf = (locale: LocaleCode, record: BreedRecord): BreedListEntry => {
  const text = record.translations.get(locale);
  // Every breed has a row in every language; a missing one is a broken load.
  if (!text) throw new Error(`Breed ${record.breed.slug} has no text in ${locale}`);
  return {
    record,
    nameKey: collationKeyOf(locale, text),
    updatedAt: breedUpdatedAt(record.breed, text),
    heightKey: sizeKeyOf(record.breed.heightMin, record.breed.heightMax),
    weightKey: sizeKeyOf(record.breed.weightMin, record.breed.weightMax),
    isHumanReviewed: text.isHumanReviewed,
  };
};

/** Every breed of `records` in `locale`, in every order. */
export const indexBreedList = (
  locale: LocaleCode,
  records: readonly BreedRecord[],
): BreedListIndex => {
  const entries = records.map((record) => entryOf(locale, record));
  const ordered = (list: BreedListEntry[]): OrderedBreeds => ({
    entries: frozenList(list),
    places: frozenMap(list.map((entry, place) => [entry.record.breed.slug, place])),
  });
  const orders: [string, OrderedBreeds][] = [];
  for (const field of ORDER_FIELDS) {
    const compare = orderComparator({ field, direction: "ASC" }, locale);
    const ascending = entries
      .map((entry) => ({ entry, position: positionOf(entry, field) }))
      .sort((left, right) => compare(left.position, right.position))
      .map(({ entry }) => entry);
    // DESC mirrors ASC, except that the breeds without a value stay last: each run reversed.
    const known = isSizeField(field)
      ? ascending.filter((entry) => positionOf(entry, field).primary !== null).length
      : ascending.length;
    const descending = [
      ...ascending.slice(0, known).reverse(),
      ...ascending.slice(known).reverse(),
    ];
    orders.push(
      [orderKey({ field, direction: "ASC" }), ordered(ascending)],
      [orderKey({ field, direction: "DESC" }), ordered(descending)],
    );
  }
  return { orders: frozenMap(orders) };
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
const unionOf = (
  breeds: ReadonlyMap<string, readonly string[]>,
  keys: readonly string[],
): Set<string> => {
  const union = new Set<string>();
  for (const key of keys) for (const slug of breeds.get(key) ?? []) union.add(slug);
  return union;
};

/** The breeds a filter allows, or null when it allows every breed. */
const allowedBreeds = (filter: BreedFilter, reference: Reference): Set<string> | null => {
  const { snapshot } = reference;
  const sets: Set<string>[] = [];
  for (const { key, kind, kindName } of ATTRIBUTE_FILTERS) {
    const slugs = filter[key] as readonly string[] | null | undefined;
    if (!slugs || slugs.length === 0) continue;
    const flag = DESCENDANT_FLAGS[kindName];
    const below = kind.isTree && (flag === undefined || filter[flag] !== false);
    const union = new Set<string>();
    for (const slug of slugs)
      for (const breed of snapshot.breedSlugs({ type: "attribute", kind: kindName, slug, below }))
        union.add(breed);
    sets.push(union);
  }
  if (filter.diseases && filter.diseases.length > 0)
    sets.push(unionOf(snapshot.diseaseBreeds, filter.diseases));
  if (filter.recognizedBy && filter.recognizedBy.length > 0)
    sets.push(unionOf(snapshot.kennelClubBreeds, filter.recognizedBy));
  if (filter.kennelClubGroup) {
    const { kennelClub, slug } = filter.kennelClubGroup;
    const known = reference.kennelClubGroups.get(kennelClub)?.bySlug.has(slug) ?? false;
    sets.push(
      new Set(known ? snapshot.breedSlugs({ type: "kennelClubGroup", kennelClub, slug }) : []),
    );
  }
  if (sets.length === 0) return null;
  const [smallest, ...others] = sets.sort((left, right) => left.size - right.size);
  return new Set([...(smallest ?? [])].filter((slug) => others.every((set) => set.has(slug))));
};

// --- Cursors --------------------------------------------------------------------------------

/**
 * What a cursor holds: the order and language it was made for and the breed's position in
 * it. The position, not an offset or a row number, so that a cursor still points between the
 * same breeds after the data is reloaded, even when its own breed is gone.
 */
type Cursor = Readonly<{ order: BreedOrder; locale: LocaleCode; position: Position }>;

const isLocale = (value: unknown): value is LocaleCode =>
  LOCALES.some((locale) => locale.code === value);

/**
 * A cursor holds the order's value as written: for NAME the key, for UPDATED_AT the date, for
 * HEIGHT and WEIGHT the size (or null) and the key; the heading and folded key follow from the
 * key. Characters past ASCII are written as JSON escapes, since base64 takes only one byte per
 * character.
 */
const encodeCursor = ({ order, locale, position }: Cursor) => {
  const name = position.name?.key ?? null;
  const value =
    order.field === "NAME"
      ? name
      : order.field === "UPDATED_AT"
        ? position.primary
        : [position.primary, name];
  return toBase64Url(
    JSON.stringify([order.field, order.direction, locale, value, position.slug]).replace(
      /[\u0080-\uffff]/g,
      (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, "0")}`,
    ),
  );
};

const isDate = (value: unknown): value is string =>
  typeof value === "string" &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  !Number.isNaN(Date.parse(value)) &&
  new Date(value).toISOString().startsWith(value);

const isKey = (value: unknown): value is string => typeof value === "string" && value !== "";

/** The position a cursor's value and slug stand for in `field`, or null for a malformed one. */
const positionFrom = (
  field: OrderField,
  locale: LocaleCode,
  value: unknown,
  slug: string,
): Position | null => {
  const nameOf = (key: string) => collationKeyOf(locale, { name: key, reading: null });
  switch (field) {
    case "NAME":
      return isKey(value) ? { primary: null, name: nameOf(value), slug } : null;
    case "UPDATED_AT":
      return isDate(value) ? { primary: value, name: null, slug } : null;
    case "HEIGHT":
    case "WEIGHT": {
      if (!Array.isArray(value) || value.length !== 2) return null;
      const [size, key]: unknown[] = value;
      if (size !== null && !(typeof size === "number" && Number.isFinite(size))) return null;
      return isKey(key) ? { primary: size, name: nameOf(key), slug } : null;
    }
  }
};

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
  const [field, direction, locale, value, slug]: unknown[] = parts;
  if (!ORDER_FIELDS.includes(field as OrderField)) return null;
  if (!DIRECTIONS.includes(direction as Direction)) return null;
  if (!isLocale(locale) || !isKey(slug)) return null;
  const position = positionFrom(field as OrderField, locale, value, slug);
  if (!position) return null;
  return {
    order: { field: field as OrderField, direction: direction as Direction },
    locale,
    position,
  };
};

// --- Connection -----------------------------------------------------------------------------

/** The arguments every `breeds` connection takes. */
export type BreedConnectionArgs = Readonly<{
  first?: number | null;
  after?: string | null;
  last?: number | null;
  before?: string | null;
  offset?: number | null;
  orderBy?: BreedOrder | null;
}>;

/** Which breeds a connection lists, before paging: a value's, or the list's searched and filtered. */
export type BreedConnectionScope =
  | Readonly<{ value: BreedScope }>
  | Readonly<{ filter?: BreedFilter | null | undefined; search?: string | null | undefined }>;

const badInput = (context: GraphqlContext, message: string) =>
  new context.GraphQLError(message, { extensions: { code: "BAD_USER_INPUT" } });

const checkSize = (context: GraphqlContext, name: string, size: number | null | undefined) => {
  if (size === null || size === undefined) return;
  if (size < 0 || size > MAX_PAGE_SIZE)
    throw badInput(context, `\`${name}\` must be from 0 to ${MAX_PAGE_SIZE}, not ${size}.`);
};

const isGiven = <Value>(value: Value | null | undefined): value is Value =>
  value !== null && value !== undefined;

/** `offset` counts from the start of the list, so it goes with `first` alone. */
const checkOffset = (context: GraphqlContext, args: BreedConnectionArgs) => {
  const { offset, first, last, after, before } = args;
  if (!isGiven(offset)) return;
  if (offset < 0) throw badInput(context, `\`offset\` must be 0 or more, not ${offset}.`);
  if (isGiven(last))
    throw badInput(
      context,
      "Pass `offset` with `first`, not with `last`; `offset` counts from the start.",
    );
  if (isGiven(after) || isGiven(before))
    throw badInput(
      context,
      `Pass \`offset\` or \`${isGiven(after) ? "after" : "before"}\`, not both; to go on from an offset page, pass its \`endCursor\` as \`after\` without \`offset\`.`,
    );
  if (!isGiven(first))
    throw badInput(
      context,
      "Pass `first` with `offset`: how many breeds to return after the ones skipped.",
    );
};

/** The breeds a connection pages through, in the order asked for. */
const matchedBreeds = (
  reference: Reference,
  scope: BreedConnectionScope,
  order: BreedOrder,
): readonly BreedListEntry[] => {
  if ("value" in scope) return reference.scopedBreeds(scope.value, order);
  const ordered = orderedBreeds(reference.breedList(), order).entries;
  const { filter, search } = scope;
  const allowed = filter ? allowedBreeds(filter, reference) : null;
  const term = searchTermOf(search ?? "");
  const wantsReviewed = filter?.isHumanReviewed;
  const reviewed = wantsReviewed !== null && wantsReviewed !== undefined;
  if (allowed === null && term === null && !reviewed) return ordered;
  const searchTexts =
    term === null
      ? new Map<string, readonly SearchText[]>()
      : reference.snapshot.breedSearchTexts();
  return ordered.filter(
    (entry) =>
      (allowed === null || allowed.has(entry.record.breed.slug)) &&
      (!reviewed || entry.isHumanReviewed === wantsReviewed) &&
      (term === null ||
        (searchTexts.get(entry.record.breed.slug) ?? []).some((text) => matchesSearch(text, term))),
  );
};

/** How many of `sorted` come before `position` (or before or at it, with `orEqual`). */
const countBefore = (
  sorted: readonly BreedListEntry[],
  field: OrderField,
  compare: (left: Position, right: Position) => number,
  position: Position,
  orEqual: boolean,
): number => {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    const order = compare(positionOf(sorted[middle] as BreedListEntry, field), position);
    if (order < 0 || (orEqual && order === 0)) low = middle + 1;
    else high = middle;
  }
  return low;
};

/** A page of breeds as the BreedConnection resolvers read it. */
export type BreedConnection = Readonly<{
  edges: () => readonly { node: BreedView | undefined; cursor: string }[];
  nodes: () => readonly BreedView[];
  pageInfo: Readonly<{
    hasNextPage: boolean;
    hasPreviousPage: boolean;
    startCursor: string | null;
    endCursor: string | null;
  }>;
  totalCount: number;
}>;

/**
 * The page of breeds `args` asks for out of `scope`, in the reference's language, as a Relay
 * connection. The same connection asked for twice in one request is worked out once.
 */
export const breedConnection = (
  context: GraphqlContext,
  reference: Reference,
  scope: BreedConnectionScope,
  args: BreedConnectionArgs,
): BreedConnection => {
  const { first, last, after, before, offset } = args;
  const order: BreedOrder = args.orderBy ?? { field: "NAME", direction: "ASC" };
  const { locale } = reference;
  if (isGiven(first) && isGiven(last)) throw badInput(context, "Pass `first` or `last`, not both.");
  checkSize(context, "first", first);
  checkSize(context, "last", last);
  checkOffset(context, args);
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

  const memoKey = JSON.stringify([
    locale,
    "value" in scope ? scopeKey(scope.value) : [scope.filter ?? null, scope.search ?? null],
    order,
    first ?? null,
    last ?? null,
    after ?? null,
    before ?? null,
    offset ?? null,
  ]);
  const known = context.connections.get(memoKey);
  if (known) return known;

  const matched = matchedBreeds(reference, scope, order);
  const total = matched.length;
  const compare = orderComparator(order, locale);
  const count = (position: Position, orEqual: boolean) =>
    countBefore(matched, order.field, compare, position, orEqual);
  let start = afterCursor ? count(afterCursor.position, true) : 0;
  let end = beforeCursor ? Math.max(start, count(beforeCursor.position, false)) : total;
  if (isGiven(offset)) start = Math.min(offset, total);
  const size = first ?? (isGiven(last) ? null : DEFAULT_PAGE_SIZE);
  if (size !== null) end = Math.min(end, start + size);
  if (isGiven(last)) start = Math.max(start, end - last);

  const page = matched.slice(start, end);
  const cursorFor = (entry: BreedListEntry) =>
    encodeCursor({ order, locale, position: positionOf(entry, order.field) });
  // Built only when asked for: a document that asks a connection for its totalCount alone,
  // as one nested in every value of a page may, needs no breed views or cursors.
  let nodes: BreedView[] | undefined;
  const nodesOf = () => {
    nodes ??= page.map((entry) => breedView(entry.record, reference));
    return nodes;
  };
  const firstEntry = page[0];
  const lastEntry = page.at(-1);
  const connection: BreedConnection = {
    edges: () => {
      const views = nodesOf();
      return page.map((entry, place) => ({ node: views[place], cursor: cursorFor(entry) }));
    },
    nodes: nodesOf,
    pageInfo: {
      hasNextPage: end < total,
      hasPreviousPage: start > 0,
      startCursor: firstEntry ? cursorFor(firstEntry) : null,
      endCursor: lastEntry ? cursorFor(lastEntry) : null,
    },
    totalCount: total,
  };
  context.connections.set(memoKey, connection);
  return connection;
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
    "The breed's height (\`heightCm\`): its min, or its max when only that is known. Breeds of the same height by name in the language asked for, then by slug. Breeds whose height is not known come last in both directions."
    HEIGHT
    "The breed's weight (\`weightKg\`): its min, or its max when only that is known. Breeds of the same weight by name in the language asked for, then by slug. Breeds whose weight is not known come last in both directions."
    WEIGHT
  }

  "Which way to order."
  enum OrderDirection {
    "From the first to the last: A to Z, oldest first, smallest first."
    ASC
    "From the last to the first: Z to A, newest first, largest first. The exact reverse of ASC, ties included, except that breeds of unknown height or weight stay last."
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
      "Breeds that have a name, reading or other name, in any language, that contains this text; the breeds still answer in the language asked for, in the order asked for. Both sides are compared folded: full-width and half-width forms alike, hiragana as katakana, Latin letters without accents and in any case (kana keep their voicing marks), with every run of spaces, punctuation and symbols as one space. The text matches as written that way, or without the spaces and marks from the start of a word, so ジャーマンシェパード finds ジャーマン・シェパード but españ does not find the end of Aqualate and the start of Spaniel. A mark at either end of the text stands for the end or start of a word, and marks alone for a break between words. Blank: no search."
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
      ) => breedConnection(context, context.snapshot().reference(locale), { search, filter }, args),
    },
  },
  nodeLoaders: {},
};
