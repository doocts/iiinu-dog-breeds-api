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
 * The field limit leaves 2x headroom over the largest; tokens have 5x headroom.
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
import { LOCALES } from "../registry/locales";
import { DEFAULT_PAGE_SIZE } from "../schema/breedList";

/** Maximum lexical tokens per document, enforced by graphql's parser. */
const GRAPHQL_MAX_TOKENS = 2_000;

/** Maximum field selections per document, counting each fragment spread's fields. */
export const GRAPHQL_MAX_FIELDS = 500;

/** Maximum aliased fields per document, counting each fragment spread's fields. */
export const GRAPHQL_MAX_ALIASES = 20;

/**
 * Maximum fields sharing one response name where graphql merges them: one selection
 * set with its inline fragments and spreads, and the merged sub-selections of fields
 * that share a response name.
 */
export const GRAPHQL_MAX_REPEATED_FIELDS = 20;

/**
 * Maximum estimated cost of the operation that runs (see estimateCost). One unit is about one
 * field the server resolves. The largest documents a client realistically sends
 * (shared/http/__tests__/clientDocuments.ts) cost: every breed on one page with every
 * attribute list and the kennel clubs, about 123,000; every breed with the slug of each value
 * and its other names, about 120,000; a club's page with every breed of each group, about
 * 84,000; every attribute list, about 92,000; one breed with every field, about 740. The
 * limit leaves 1.6x headroom over the largest. It rejects a page of breeds that lists the
 * breeds or the breed ids of each breed's values (225,000 to millions), and pages of breeds
 * nested in the values of other pages. Every field of every breed takes pages of about 200.
 */
export const GRAPHQL_MAX_COST = 200_000;

/**
 * How many items the cost estimate assumes a list without a page size returns, by field name,
 * in the manner of the `@listSize(assumedSize:)` of the GraphQL cost directives. Every list the
 * schema returns, of objects or of scalars, takes its size from here, so a list that can be long
 * cannot hide inside a page of breeds. Each size is about the mean in the data:
 * - `breedIds`: a value, disease or group lists about 35 breeds, more with its descendants.
 * - `groups`, `children`: a club has up to 10 top-level groups; a group or region a few more.
 * - `recognitions`: one per club.
 * - the lists that hold one item per language.
 * Any other list (a breed's colors, roles or diseases, a picture list, the root lists of
 * values) counts as DEFAULT_LIST_SIZE_ESTIMATE. The root lists hold up to a few hundred
 * values, but they are not nested in anything, and what each value selects is cheap unless it
 * nests a connection, which this factor then multiplies.
 */
export const LIST_SIZE_ESTIMATES: Readonly<Record<string, number>> = {
  breedIds: 50,
  groups: 10,
  ancestors: 3,
  recognitions: 3,
  alternativeNames: 3,
  translations: LOCALES.length,
  translatedLocales: LOCALES.length,
  locales: LOCALES.length,
  hexCodes: 3,
  images: 2,
  sources: 2,
};

export const DEFAULT_LIST_SIZE_ESTIMATE = 5;

/**
 * The most breeds the estimate assumes a connection returns, whatever its page size: no page
 * holds more breeds than the data has. A little above the number of breeds today, so that
 * the data can grow; `shared/http/__tests__/operationLimits.test.ts` checks it covers them.
 */
export const BREED_COUNT_ESTIMATE = 1_200;

/**
 * The most breeds the estimate assumes a connection inside a list returns: the breeds of each
 * breed's country, of each group of a club, of each size. Such a connection lists one value's
 * or one group's breeds, and while most hold a few dozen, the largest hold a few hundred. With
 * the breed count instead, a club's page with every breed of each of its 50 groups and sections
 * would look as costly as the breeds of every color of every size, which returns 100 times more.
 */
export const NESTED_CONNECTION_SIZE_ESTIMATE = 200;

export const OPERATION_LIMIT_ERROR_CODE = "OPERATION_TOO_LARGE";

export type DocumentCost = {
  fields: number;
  aliases: number;
  cyclic?: boolean;
  /** A fragment name defined more than once. */
  duplicateFragment?: string;
};

/**
 * Counts field selections and aliases in every operation and fragment of a document,
 * expanding a fragment once per spread. A fragment that no operation spreads is still
 * counted once, because graphql's rules validate it all the same. Each fragment is
 * measured once (memoised), so this is linear in the document size. Unknown spreads
 * count as nothing (graphql's own rules reject them); a fragment cycle sets `cyclic`,
 * because graphql-depth-limit would otherwise recurse through it until the stack
 * overflows. A fragment name defined twice sets `duplicateFragment`: only one of the
 * two could be measured by name, yet the rules validate both.
 */
export const measureDocument = (document: DocumentNode): DocumentCost => {
  const fragments = new Map<string, SelectionSetNode>();
  let duplicateFragment: string | undefined;
  for (const definition of document.definitions) {
    if (definition.kind !== "FragmentDefinition") continue;
    if (fragments.has(definition.name.value)) duplicateFragment ??= definition.name.value;
    fragments.set(definition.name.value, definition.selectionSet);
  }
  if (duplicateFragment) return { fields: 0, aliases: 0, duplicateFragment };
  const memo = new Map<string, DocumentCost>();
  const visiting = new Set<string>();
  let cyclic = false;

  const measureSelectionSet = (set: SelectionSetNode): DocumentCost => {
    let fields = 0;
    let aliases = 0;
    for (const selection of set.selections) {
      let cost: DocumentCost = { fields: 0, aliases: 0 };
      if (selection.kind === "Field") {
        fields += 1;
        if (selection.alias) aliases += 1;
        if (selection.selectionSet) cost = measureSelectionSet(selection.selectionSet);
      } else if (selection.kind === "InlineFragment") {
        cost = measureSelectionSet(selection.selectionSet);
      } else {
        cost = measureFragment(selection.name.value);
      }
      fields += cost.fields;
      aliases += cost.aliases;
    }
    return { fields, aliases };
  };

  const measureFragment = (name: string): DocumentCost => {
    const known = memo.get(name);
    if (known) return known;
    const set = fragments.get(name);
    if (visiting.has(name)) cyclic = true;
    if (!set || visiting.has(name)) return { fields: 0, aliases: 0 };
    visiting.add(name);
    const cost = measureSelectionSet(set);
    visiting.delete(name);
    memo.set(name, cost);
    return cost;
  };

  let fields = 0;
  let aliases = 0;
  const add = (cost: DocumentCost) => {
    fields += cost.fields;
    aliases += cost.aliases;
  };
  for (const definition of document.definitions) {
    if (definition.kind === "OperationDefinition")
      add(measureSelectionSet(definition.selectionSet));
  }
  // Fragments no operation reached; a fragment spread only by another of them may be
  // counted twice, which errs on the side of rejecting.
  for (const name of fragments.keys()) {
    if (!memo.has(name)) add(measureFragment(name));
  }
  return cyclic ? { fields, aliases, cyclic } : { fields, aliases };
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
  cyclic,
  duplicateFragment,
}: DocumentCost): string | null => {
  if (duplicateFragment) return `Query defines the fragment "${duplicateFragment}" more than once.`;
  if (cyclic) return "Query contains a fragment that spreads itself.";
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
 * every field costs 1 plus what it selects, a field with `first`/`last` (a connection)
 * multiplies what it selects by its page size (`first` or `last` or the default page size, at
 * most BREED_COUNT_ESTIMATE), and a list without a page size, of objects or of scalars,
 * multiplies by its assumed size (LIST_SIZE_ESTIMATES). The `edges` and `nodes` of a connection
 * are already counted by its page size. So nesting lists multiplies their sizes, as it
 * multiplies what the server returns.
 *
 * It runs on a validated document with its variables: a page size given as a variable is
 * that variable's value. Both branches of `@skip`/`@include` count, and so does every type
 * condition, which errs on the side of rejecting. Introspection fields cost 1 each: what they
 * return is bounded by the schema, not by the data.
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

  const pageSize = (field: FieldNode, inList: boolean): number => {
    const argument = (name: string) =>
      intOf(field.arguments?.find((candidate) => candidate.name.value === name)?.value);
    const first = argument("first");
    const last = argument("last");
    const size =
      first === undefined && last === undefined
        ? DEFAULT_PAGE_SIZE
        : Math.max(first ?? 0, last ?? 0);
    // A size outside the range fails in the resolver with a clearer message.
    return Math.min(
      Math.max(size, 0),
      inList ? NESTED_CONNECTION_SIZE_ESTIMATE : BREED_COUNT_ESTIMATE,
    );
  };

  // Type names, not graphql's own type guards: each runtime builds the schema with its own copy
  // of graphql, and the guards only recognise types of the copy that defines them.
  const fieldsOf = (typeName: string) => {
    const type = schema.getType(typeName);
    return type && "getInterfaces" in type ? type.getFields() : undefined;
  };
  // Relay names every connection type "…Connection".
  const isConnectionType = (typeName: string) => typeName.endsWith("Connection");

  const selectionSetCost = (
    set: SelectionSetNode,
    typeName: string,
    expanding: Set<string>,
    inList: boolean,
  ): number => {
    let cost = 0;
    for (const selection of set.selections) {
      if (selection.kind === "InlineFragment") {
        cost += selectionSetCost(
          selection.selectionSet,
          selection.typeCondition?.name.value ?? typeName,
          expanding,
          inList,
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
          inList,
        );
        expanding.delete(name);
        continue;
      }
      cost += 1;
      const name = selection.name.value;
      const definition = name.startsWith("__") ? undefined : fieldsOf(typeName)?.[name];
      if (!definition) continue;
      const typeText = String(definition.type);
      let multiplier = 0;
      let many = false;
      if (
        definition.args.some((argument) => argument.name === "first" || argument.name === "last")
      ) {
        multiplier = pageSize(selection, inList);
        many = true;
      } else if (typeText.startsWith("[") && !isConnectionType(typeName)) {
        multiplier = LIST_SIZE_ESTIMATES[name] ?? DEFAULT_LIST_SIZE_ESTIMATE;
        many = true;
      } else if (selection.selectionSet) multiplier = 1;
      // A scalar costs nothing beyond its field, but a list of scalars costs one per item.
      const childCost = selection.selectionSet
        ? selectionSetCost(
            selection.selectionSet,
            typeText.replace(/[[\]!]/g, ""),
            expanding,
            inList || many,
          )
        : 1;
      cost += multiplier * childCost;
    }
    return cost;
  };

  const rootType =
    operation.operation === "query"
      ? "Query"
      : operation.operation === "mutation"
        ? "Mutation"
        : "Subscription";
  return selectionSetCost(operation.selectionSet, rootType, new Set(), false);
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
