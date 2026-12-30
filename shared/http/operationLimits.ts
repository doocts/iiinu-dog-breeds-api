/**
 * Cost limits for GraphQL documents, shared by the Node and Workers servers.
 * Runtime-neutral: only graphql / @envelop types are imported, and each runtime passes
 * its own GraphQLError so Yoga recognises (and does not mask) the errors.
 *
 * The depth limit alone admits documents that repeat or alias a cheap field thousands
 * of times; graphql's built-in validation rules are quadratic in such documents and
 * execution multiplies with every alias. These limits run before those rules. The cost
 * limit runs last, before execution: it is what bounds pages of breeds, aliased or nested.
 *
 * Measured on the largest documents a client realistically sends
 * (shared/http/__tests__/clientDocuments.ts; fields with fragment spreads expanded /
 * aliases / lexical tokens):
 *   - one breed with every field, in every language: 239 / 0 / 346
 *   - every attribute list with breed ids, the diseases and the kennel clubs: 212 / 0 / 353
 *   - both lists and every breed on one page in one document: 239 / 0 / 400
 *   - graphql's full introspection query (codegen, GraphiQL): 229 / 0 / 183
 * The field limit leaves 2x headroom over the largest; tokens have 5x headroom. Each attribute
 * kind adds about ten fields to the largest, so the field limit is raised with the registry
 * (CONTRIBUTING.md, "Add an attribute kind").
 *
 * The field limit alone does not bound validation: OverlappingFieldsCanBeMerged
 * compares fields that share a response name pairwise, so 220 copies of
 * `breed(slug: "x") { id }` (440 fields) took about 200 ms to validate on a
 * developer laptop. With at most 20 repeats, the slowest documents found within all
 * the limits (200 distinct fragments spread in one selection set; 25 names repeated
 * 20 times each) validated in under 20 ms on the same machine.
 */

import type { Plugin } from "@envelop/core";
import type {
  DocumentNode,
  FieldNode,
  FragmentDefinitionNode,
  GraphQLError,
  GraphQLSchema,
  OperationDefinitionNode,
  SelectionSetNode,
  ValueNode,
} from "graphql";
import { ATTRIBUTE_KINDS, type AttributeKindName, type BREED_FIELDS } from "../registry/attributes";
import { LOCALES } from "../registry/locales";
import { DEFAULT_PAGE_SIZE } from "../schema/breedList";

/** Maximum lexical tokens per document, enforced by graphql's parser. */
const GRAPHQL_MAX_TOKENS = 2_000;

/** Maximum field selections per document, counting each fragment spread's fields. */
export const GRAPHQL_MAX_FIELDS = 500;

/** Maximum aliased fields per document, counting each fragment spread's fields. */
export const GRAPHQL_MAX_ALIASES = 20;

/**
 * Maximum length of a response name (an alias, or a field's name where it has none). An alias is
 * one token however long it is, so neither the token limit nor the alias limit bounds it, and a
 * long one is repeated in the response once per object: a 2,000-character alias of `__typename`
 * on every breed of a few thousand pages of breeds made a 400 MB response.
 */
export const GRAPHQL_MAX_NAME_LENGTH = 64;

/**
 * Maximum `__schema` fields per document, counting each fragment spread's. The schema's
 * introspection is the same whoever asks, and aliasing it repeats a response of about 130 KB.
 */
export const GRAPHQL_MAX_SCHEMA_FIELDS = 1;

/**
 * Maximum fields sharing one response name where graphql merges them: one selection
 * set with its inline fragments and spreads, and the merged sub-selections of fields
 * that share a response name.
 */
export const GRAPHQL_MAX_REPEATED_FIELDS = 20;

/**
 * Maximum estimated cost of the operation that runs (see estimateCost): about the number of
 * values the response can hold. The largest documents a client realistically sends
 * (shared/http/__tests__/clientDocuments.ts) cost at most about a third of it; their costs and
 * the reviewed abusive documents are listed in docs/api.md#limits. What a value weighs varies
 * (a breed's history is a few hundred characters, its slug a few), so the response budget
 * (responseBudget.ts) bounds the bytes as well.
 */
export const GRAPHQL_MAX_COST = 300_000;

/**
 * What a connection costs for each object it is selected on, besides its fields: the work of
 * finding and counting its breeds, which a page of none (`first: 0`, for `totalCount`) asks
 * for as well. Without it, `totalCount` of the breeds of each color of every breed cost about
 * one per color, and 20 aliases of it ran for seconds within the limit.
 */
export const CONNECTION_BASE_COST = 10;

/**
 * Upper bounds of what the data holds, which the cost estimate counts with in the manner of
 * the `@listSize` of the GraphQL cost directives. They are not guesses:
 * `shared/http/__tests__/sizeBounds.test.ts` reads the data in `data/` and fails when any is
 * exceeded, naming what the data holds, so a bound is raised with the data and never drifts
 * below it. Each is about a quarter above the data, so that it can grow.
 */
export const SIZE_BOUNDS = {
  /** Breeds in the data. */
  breeds: 1_300,
  /** A value's or group's children, and a club's top-level groups. */
  children: 20,
  /** A value's ancestors. */
  ancestors: 5,
  /** A color's hex codes. */
  hexCodes: 4,
  /** A disease's sources in one language. */
  sources: 3,
  /** A breed's pictures: one per view. */
  imagesPerBreed: 2,
} as const;

/**
 * A list of values: how many it holds (`values`), the most breeds one of them has
 * (`breedsPerValue`, with the values below it for a tree), and the breeds of all of them added
 * up (`links`), which bounds the breeds of every value of the list together.
 */
export type ValueBound = Readonly<{ values: number; breedsPerValue: number; links: number }>;

export const VALUE_BOUNDS: Readonly<
  Record<AttributeKindName | "diseases" | "kennel-clubs" | "kennel-club-groups", ValueBound>
> = {
  sizes: { values: 10, breedsPerValue: 450, links: 1_300 },
  "breed-types": { values: 10, breedsPerValue: 900, links: 1_300 },
  statuses: { values: 10, breedsPerValue: 600, links: 1_300 },
  roles: { values: 40, breedsPerValue: 950, links: 3_400 },
  "coat-types": { values: 20, breedsPerValue: 500, links: 1_300 },
  "body-shapes": { values: 10, breedsPerValue: 700, links: 1_300 },
  "head-shapes": { values: 10, breedsPerValue: 500, links: 1_300 },
  "leg-lengths": { values: 10, breedsPerValue: 700, links: 1_300 },
  countries: { values: 300, breedsPerValue: 800, links: 3_800 },
  colors: { values: 200, breedsPerValue: 800, links: 4_700 },
  patterns: { values: 25, breedsPerValue: 750, links: 2_700 },
  "eye-colors": { values: 25, breedsPerValue: 850, links: 1_500 },
  "ear-types": { values: 15, breedsPerValue: 550, links: 1_400 },
  "tail-types": { values: 40, breedsPerValue: 300, links: 1_450 },
  diseases: { values: 240, breedsPerValue: 450, links: 2_100 },
  "kennel-clubs": { values: 10, breedsPerValue: 500, links: 2_900 },
  /** Every group, section and class of every club. */
  "kennel-club-groups": { values: 130, breedsPerValue: 110, links: 3_300 },
};

/** A list field of a breed: the most values one breed has, and the values of every breed. */
export type BreedListBound = Readonly<{ perBreed: number; links: number }>;

type BreedListField =
  | Extract<(typeof BREED_FIELDS)[number], { cardinality: "many" }>["field"]
  | "diseases"
  | "alternativeNames"
  | "recognitions";

export const BREED_LIST_BOUNDS: Readonly<Record<BreedListField, BreedListBound>> = {
  roles: { perBreed: 5, links: 1_300 },
  colors: { perBreed: 20, links: 4_700 },
  patterns: { perBreed: 10, links: 2_700 },
  eyeColors: { perBreed: 7, links: 1_500 },
  earTypes: { perBreed: 5, links: 1_400 },
  tailTypes: { perBreed: 7, links: 1_450 },
  diseases: { perBreed: 25, links: 2_100 },
  /** In every language. */
  alternativeNames: { perBreed: 30, links: 4_000 },
  recognitions: { perBreed: 10, links: 2_900 },
};

/**
 * How a list field's size is bounded: at most `perParent` items for each object that holds
 * it, and, when those objects are distinct (each value of a root list, each breed of the root
 * page), at most `total` items for all of them together. `distinct` says whether the items are
 * distinct in turn: the children of distinct values are, the breeds of distinct values are
 * not (a breed has several colors).
 */
type ListBound = Readonly<{ perParent: number; total?: number; distinct: boolean }>;

const BOUND_OF_TYPE: ReadonlyMap<string, ValueBound> = new Map([
  ...ATTRIBUTE_KINDS.map(({ kind, typeName }) => [typeName, VALUE_BOUNDS[kind]] as const),
  ["Disease", VALUE_BOUNDS.diseases],
  ["KennelClub", VALUE_BOUNDS["kennel-clubs"]],
  ["KennelClubGroup", VALUE_BOUNDS["kennel-club-groups"]],
]);

/** The largest of every list: what a list the tables do not know is assumed to hold. */
const LARGEST_LIST = Math.max(
  ...[...BOUND_OF_TYPE.values()].map(({ links }) => links),
  ...Object.values(BREED_LIST_BOUNDS).map(({ links }) => links),
);

const PER_LANGUAGE: ListBound = { perParent: LOCALES.length, distinct: true };

const OTHER_LISTS: Readonly<Record<string, ListBound>> = {
  images: { perParent: SIZE_BOUNDS.imagesPerBreed, distinct: true },
  ancestors: { perParent: SIZE_BOUNDS.ancestors, distinct: false },
  hexCodes: { perParent: SIZE_BOUNDS.hexCodes, distinct: true },
  sources: { perParent: SIZE_BOUNDS.sources, distinct: true },
  translations: PER_LANGUAGE,
  translatedLocales: PER_LANGUAGE,
  locales: PER_LANGUAGE,
};

/**
 * The bound of list field `field` of type `typeName`, whose items are of type `itemType`, or
 * undefined for a list the tables do not cover. `shared/http/__tests__/sizeBounds.test.ts`
 * fails on a list field of the schema that has none.
 */
export const listBound = (
  typeName: string,
  field: string,
  itemType: string,
): ListBound | undefined => {
  if (typeName === "Query") {
    if (field === "breeds")
      return { perParent: SIZE_BOUNDS.breeds, total: SIZE_BOUNDS.breeds, distinct: true };
    const items = BOUND_OF_TYPE.get(itemType);
    if (items) return { perParent: items.values, total: items.values, distinct: true };
    return OTHER_LISTS[field];
  }
  if (typeName === "Breed" && field in BREED_LIST_BOUNDS) {
    const { perBreed, links } = BREED_LIST_BOUNDS[field as BreedListField];
    // Other names and recognitions belong to their breed; values are shared between breeds.
    return { perParent: perBreed, total: links, distinct: !BOUND_OF_TYPE.has(itemType) };
  }
  const own = BOUND_OF_TYPE.get(typeName);
  if (own && (field === "breeds" || field === "breedIds"))
    return { perParent: own.breedsPerValue, total: own.links, distinct: false };
  if (field === "children" || field === "groups") {
    const items = BOUND_OF_TYPE.get(itemType);
    if (items) return { perParent: SIZE_BOUNDS.children, total: items.values, distinct: true };
  }
  return OTHER_LISTS[field];
};

const UNKNOWN_LIST: ListBound = { perParent: LARGEST_LIST, distinct: false };

export const OPERATION_LIMIT_ERROR_CODE = "OPERATION_TOO_LARGE";

export type DocumentCost = {
  fields: number;
  aliases: number;
  /** `__schema` fields. */
  schemaFields: number;
  /** The longest response name. */
  longestName: number;
  cyclic?: boolean;
  /** A fragment name defined more than once. */
  duplicateFragment?: string;
};

const NO_COST: DocumentCost = Object.freeze({
  fields: 0,
  aliases: 0,
  schemaFields: 0,
  longestName: 0,
});

/** Adds `cost` to `total`, in place. */
const add = (total: DocumentCost, cost: DocumentCost): void => {
  total.fields += cost.fields;
  total.aliases += cost.aliases;
  total.schemaFields += cost.schemaFields;
  total.longestName = Math.max(total.longestName, cost.longestName);
};

/**
 * Counts field selections, aliases and `__schema` fields in every operation and fragment of a
 * document, and finds its longest response name, expanding a fragment once per spread. A
 * fragment that no operation spreads is still counted once, because graphql's rules validate it
 * all the same. Each fragment is measured once (memoised), so this is linear in the document
 * size. Unknown spreads count as nothing (graphql's own rules reject them); a fragment cycle sets
 * `cyclic`, because graphql-depth-limit would otherwise recurse through it until the stack
 * overflows. A fragment name defined twice sets `duplicateFragment`: only one of the two could be
 * measured by name, yet the rules validate both.
 */
export const measureDocument = (document: DocumentNode): DocumentCost => {
  const fragments = new Map<string, SelectionSetNode>();
  let duplicateFragment: string | undefined;
  for (const definition of document.definitions) {
    if (definition.kind !== "FragmentDefinition") continue;
    if (fragments.has(definition.name.value)) duplicateFragment ??= definition.name.value;
    fragments.set(definition.name.value, definition.selectionSet);
  }
  if (duplicateFragment) return { ...NO_COST, duplicateFragment };
  const memo = new Map<string, DocumentCost>();
  const visiting = new Set<string>();
  let cyclic = false;

  const measureSelectionSet = (set: SelectionSetNode): DocumentCost => {
    const total = { ...NO_COST };
    for (const selection of set.selections) {
      let cost: DocumentCost = NO_COST;
      if (selection.kind === "Field") {
        total.fields += 1;
        if (selection.alias) total.aliases += 1;
        if (selection.name.value === "__schema") total.schemaFields += 1;
        const name = selection.alias?.value ?? selection.name.value;
        total.longestName = Math.max(total.longestName, name.length);
        if (selection.selectionSet) cost = measureSelectionSet(selection.selectionSet);
      } else if (selection.kind === "InlineFragment") {
        cost = measureSelectionSet(selection.selectionSet);
      } else {
        cost = measureFragment(selection.name.value);
      }
      add(total, cost);
    }
    return total;
  };

  const measureFragment = (name: string): DocumentCost => {
    const known = memo.get(name);
    if (known) return known;
    const set = fragments.get(name);
    if (visiting.has(name)) cyclic = true;
    if (!set || visiting.has(name)) return NO_COST;
    visiting.add(name);
    const cost = measureSelectionSet(set);
    visiting.delete(name);
    memo.set(name, cost);
    return cost;
  };

  const total = { ...NO_COST };
  for (const definition of document.definitions) {
    if (definition.kind === "OperationDefinition")
      add(total, measureSelectionSet(definition.selectionSet));
  }
  // Fragments no operation reached; a fragment spread only by another of them may be
  // counted twice, which errs on the side of rejecting.
  for (const name of fragments.keys()) {
    if (!memo.has(name)) add(total, measureFragment(name));
  }
  return cyclic ? { ...total, cyclic } : total;
};

/**
 * The largest number of fields that graphql's OverlappingFieldsCanBeMerged rule would
 * compare pairwise under one response name. Fields are grouped the way the rule merges
 * them: through inline fragments and spreads, then into the combined sub-selections of
 * each group. Every operation and fragment definition is a starting point, since the
 * rule validates each. Run it only on a document within the field limit: it expands
 * fragments per spread. A spread already being expanded is skipped (graphql rejects
 * the cycle).
 */
export const maxRepeatedFields = (document: DocumentNode): number => {
  const fragments = new Map<string, SelectionSetNode>();
  for (const definition of document.definitions) {
    if (definition.kind === "FragmentDefinition")
      fragments.set(definition.name.value, definition.selectionSet);
  }

  const group = (
    set: SelectionSetNode,
    groups: Map<string, FieldNode[]>,
    expanding: Set<string>,
  ): void => {
    for (const selection of set.selections) {
      if (selection.kind === "Field") {
        const name = selection.alias?.value ?? selection.name.value;
        const fields = groups.get(name);
        if (fields) fields.push(selection);
        else groups.set(name, [selection]);
      } else if (selection.kind === "InlineFragment") {
        group(selection.selectionSet, groups, expanding);
      } else {
        const name = selection.name.value;
        const fragment = fragments.get(name);
        if (!fragment || expanding.has(name)) continue;
        expanding.add(name);
        group(fragment, groups, expanding);
        expanding.delete(name);
      }
    }
  };

  const measure = (sets: readonly SelectionSetNode[]): number => {
    const groups = new Map<string, FieldNode[]>();
    for (const set of sets) group(set, groups, new Set());
    let max = 0;
    for (const fields of groups.values()) {
      max = Math.max(max, fields.length);
      const children = fields.flatMap((field) => (field.selectionSet ? [field.selectionSet] : []));
      if (children.length > 0) max = Math.max(max, measure(children));
    }
    return max;
  };

  let max = 0;
  for (const definition of document.definitions) {
    if (definition.kind === "OperationDefinition" || definition.kind === "FragmentDefinition")
      max = Math.max(max, measure([definition.selectionSet]));
  }
  return max;
};

/** Message for a document over the limits, or null when it is within them. */
const operationLimitViolation = ({
  fields,
  aliases,
  schemaFields,
  longestName,
  cyclic,
  duplicateFragment,
}: DocumentCost): string | null => {
  if (duplicateFragment) return `Query defines the fragment "${duplicateFragment}" more than once.`;
  if (cyclic) return "Query contains a fragment that spreads itself.";
  if (longestName > GRAPHQL_MAX_NAME_LENGTH)
    return `Query has a response name (an alias or a field name) of ${longestName} characters; the limit is ${GRAPHQL_MAX_NAME_LENGTH} characters.`;
  if (schemaFields > GRAPHQL_MAX_SCHEMA_FIELDS)
    return `Query selects __schema ${schemaFields} times; the limit is ${GRAPHQL_MAX_SCHEMA_FIELDS}.`;
  if (fields > GRAPHQL_MAX_FIELDS)
    return `Query selects ${fields} fields; the limit is ${GRAPHQL_MAX_FIELDS}.`;
  if (aliases > GRAPHQL_MAX_ALIASES)
    return `Query uses ${aliases} aliases; the limit is ${GRAPHQL_MAX_ALIASES}.`;
  return null;
};

type CostInput = {
  schema: Pick<GraphQLSchema, "getType">;
  document: DocumentNode;
  operationName?: string | null | undefined;
  variableValues?: Readonly<Record<string, unknown>> | null | undefined;
};

/**
 * An upper estimate of the work an operation asks for, in the manner of the common
 * complexity analyses (graphql-query-complexity's simple estimator, GitHub's node limit):
 * every field costs 1 plus what it selects, a field with `first`/`last` (a connection) costs
 * CONNECTION_BASE_COST more and multiplies what it selects by its page size (`first` or `last`
 * or the default page size, at most the breeds it can hold), and a list without a page size, of
 * objects or of scalars, multiplies by its bound (listBound). The `edges` and `nodes` of a
 * connection are already counted by its page size. So nesting lists multiplies their sizes, as
 * it multiplies what the server returns.
 *
 * It runs on a validated document with its variables: a page size given as a variable is
 * that variable's value. Both branches of `@skip`/`@include` count, and so does every type
 * condition, which errs on the side of rejecting. Introspection fields cost 1 each: what they
 * return is bounded by the schema, not by the data, and `__schema` is asked for once at most.
 */
export const estimateCost = ({
  schema,
  document,
  operationName,
  variableValues,
}: CostInput): number => {
  const fragments = new Map<string, FragmentDefinitionNode>();
  const operations: OperationDefinitionNode[] = [];
  for (const definition of document.definitions) {
    if (definition.kind === "FragmentDefinition") fragments.set(definition.name.value, definition);
    else if (definition.kind === "OperationDefinition") operations.push(definition);
  }
  const operation = operationName
    ? operations.find((candidate) => candidate.name?.value === operationName)
    : operations[0];
  if (!operation) return 0;
  const rootType =
    operation.operation === "query"
      ? "Query"
      : operation.operation === "mutation"
        ? "Mutation"
        : "Subscription";
  const variables = variableValues ?? {};
  const variableDefaults = new Map<string, ValueNode>();
  for (const definition of operation.variableDefinitions ?? []) {
    if (definition.defaultValue)
      variableDefaults.set(definition.variable.name.value, definition.defaultValue);
  }

  const intOf = (value: ValueNode | undefined): number | undefined => {
    if (!value) return undefined;
    if (value.kind === "IntValue") return Number.parseInt(value.value, 10);
    if (value.kind !== "Variable") return undefined;
    const given = variables[value.name.value];
    if (typeof given === "number") return given;
    if (given === undefined) return intOf(variableDefaults.get(value.name.value));
    return undefined;
  };

  const pageSize = (field: FieldNode): number => {
    const argument = (name: string) =>
      intOf(field.arguments?.find((candidate) => candidate.name.value === name)?.value);
    const first = argument("first");
    const last = argument("last");
    const size =
      first === undefined && last === undefined
        ? DEFAULT_PAGE_SIZE
        : Math.max(first ?? 0, last ?? 0);
    // A size outside the range fails in the resolver with a clearer message.
    return Math.min(Math.max(size, 0), SIZE_BOUNDS.breeds);
  };

  // Type names, not graphql's own type guards: each runtime builds the schema with its own copy
  // of graphql, and the guards only recognise types of the copy that defines them.
  const fieldsOf = (typeName: string) => {
    const type = schema.getType(typeName);
    return type && "getInterfaces" in type ? type.getFields() : undefined;
  };
  // Relay names every connection type "…Connection" and its edges "…Edge".
  const isConnectionType = (typeName: string) => typeName.endsWith("Connection");
  const isEdgeType = (typeName: string) => typeName.endsWith("Edge");

  /**
   * At most how many objects a selection set is selected on (`count`), whether they are
   * distinct, and for a connection, how many items its nodes or edges hold together.
   */
  type Place = Readonly<{
    count: number;
    distinct: boolean;
    items: number;
    itemsDistinct: boolean;
  }>;

  const itemsOf = (place: Place, bound: ListBound, perParent: number) => {
    const all = place.count * perParent;
    return place.distinct && bound.total !== undefined ? Math.min(all, bound.total) : all;
  };

  const selectionSetCost = (
    set: SelectionSetNode,
    typeName: string,
    expanding: Set<string>,
    place: Place,
  ): number => {
    let cost = 0;
    for (const selection of set.selections) {
      if (selection.kind === "InlineFragment") {
        cost += selectionSetCost(
          selection.selectionSet,
          selection.typeCondition?.name.value ?? typeName,
          expanding,
          place,
        );
        continue;
      }
      if (selection.kind === "FragmentSpread") {
        const name = selection.name.value;
        const fragment = fragments.get(name);
        if (!fragment || expanding.has(name)) continue;
        expanding.add(name);
        cost += selectionSetCost(
          fragment.selectionSet,
          fragment.typeCondition.name.value,
          expanding,
          place,
        );
        expanding.delete(name);
        continue;
      }
      // One value per object the field is selected on.
      cost += place.count;
      const name = selection.name.value;
      const definition = name.startsWith("__") ? undefined : fieldsOf(typeName)?.[name];
      if (!definition) continue;
      const typeText = String(definition.type);
      const childType = typeText.replace(/[[\]!]/g, "");
      const isList = typeText.startsWith("[");
      let child: Place;
      if (
        definition.args.some((argument) => argument.name === "first" || argument.name === "last")
      ) {
        // A connection: one object per parent, holding the page of each.
        cost += place.count * CONNECTION_BASE_COST;
        const bound = listBound(typeName, name, "Breed") ?? UNKNOWN_LIST;
        const items = itemsOf(place, bound, Math.min(pageSize(selection), bound.perParent));
        child = { count: place.count, distinct: false, items, itemsDistinct: bound.distinct };
      } else if (isList && isConnectionType(typeName)) {
        // A connection's nodes or edges: the page it holds.
        child = {
          count: place.items,
          distinct: place.itemsDistinct,
          items: 0,
          itemsDistinct: false,
        };
      } else if (isList) {
        const bound = listBound(typeName, name, childType) ?? UNKNOWN_LIST;
        const items = itemsOf(place, bound, bound.perParent);
        // A list of scalars costs one per item.
        if (!selection.selectionSet) {
          cost += items;
          continue;
        }
        child = {
          count: items,
          distinct: place.distinct && bound.distinct,
          items: 0,
          itemsDistinct: false,
        };
      } else if (selection.selectionSet) {
        // One object per parent; an edge's node is as distinct as the edges.
        child = isEdgeType(typeName)
          ? place
          : { count: place.count, distinct: place.count <= 1, items: 0, itemsDistinct: false };
      } else continue;
      if (selection.selectionSet)
        cost += selectionSetCost(selection.selectionSet, childType, expanding, child);
    }
    return cost;
  };

  return selectionSetCost(operation.selectionSet, rootType, new Set(), {
    count: 1,
    distinct: true,
    items: 0,
    itemsDistinct: false,
  });
};

type GraphQLErrorClass = new (
  message: string,
  options?: { extensions?: Record<string, unknown> },
) => GraphQLError;

/**
 * Envelop plugin that caps tokens at parse time, field/alias counts before the built-in
 * validation rules run, and the estimated cost before execution, once the variables are
 * known. Pass the runtime's own `GraphQLError` class.
 */
export const useOperationLimits = (GraphQLErrorCtor: GraphQLErrorClass): Plugin => ({
  onParse({ parseFn, setParseFn }) {
    setParseFn((source, options) => parseFn(source, { ...options, maxTokens: GRAPHQL_MAX_TOKENS }));
  },
  onValidate({ params, setResult }) {
    let message = operationLimitViolation(measureDocument(params.documentAST));
    if (!message) {
      const repeated = maxRepeatedFields(params.documentAST);
      if (repeated > GRAPHQL_MAX_REPEATED_FIELDS)
        message = `Query selects one field name ${repeated} times in the same place; the limit is ${GRAPHQL_MAX_REPEATED_FIELDS}.`;
    }
    if (message)
      setResult([
        new GraphQLErrorCtor(message, {
          extensions: { code: OPERATION_LIMIT_ERROR_CODE },
        }),
      ]);
  },
  onExecute({ args, setResultAndStopExecution }) {
    const cost = estimateCost(args);
    if (cost > GRAPHQL_MAX_COST)
      setResultAndStopExecution({
        errors: [
          new GraphQLErrorCtor(
            `Query may cost ${cost}; the limit is ${GRAPHQL_MAX_COST}. Ask for smaller pages (\`first\`, \`last\`) or nest fewer lists of breeds.`,
            { extensions: { code: OPERATION_LIMIT_ERROR_CODE, cost, limit: GRAPHQL_MAX_COST } },
          ),
        ],
      });
  },
});
