/**
 * A budget on the size of a response, counted while the operation runs, so that no document
 * can build a response larger than MAX_RESPONSE_BYTES whatever the cost estimate made of it.
 * The estimate (operationLimits.ts) rejects most large documents before they run, but it
 * counts values, not bytes, and a breed's texts weigh a hundred times its slug.
 *
 * Every field's resolver is wrapped, in the way @envelop/on-resolve wraps them: each value a
 * field returns adds about what it adds to the JSON response (its response key and the value's
 * UTF-8 length). `__typename` is graphql's own field, which no wrapper reaches, so each object a
 * field returns adds the `__typename` fields selected on it as well. Once the total passes the
 * budget, every later resolver throws before it runs, so the operation stops building values,
 * and the result is replaced by one error. The same happens to an operation still running
 * EXECUTION_DEADLINE_MS after the data was loaded: the estimate bounds the values, but not every
 * way of making each one slow. Runtime-neutral: only graphql / @envelop types are imported.
 */

import type { Plugin } from "@envelop/core";
import type {
  FragmentDefinitionNode,
  GraphQLError,
  GraphQLFieldResolver,
  GraphQLResolveInfo,
  GraphQLSchema,
  SelectionSetNode,
} from "graphql";
import { OPERATION_LIMIT_ERROR_CODE } from "./operationLimits";

/**
 * The most bytes a response may hold, about. The largest documents a client realistically
 * sends return under 4 MB on the data today (shared/http/__tests__/sizeBounds.test.ts checks
 * them against half of this).
 */
export const MAX_RESPONSE_BYTES = 10_000_000;

/**
 * How long an operation may run before its later resolvers fail, in milliseconds. The slowest
 * documents a client realistically sends (shared/http/__tests__/clientDocuments.ts) run in under
 * half a second on local Workers. A Worker's clock moves on only at I/O, so in production this
 * stops an operation that waits, not one that only computes; the cost estimate bounds those.
 */
export const EXECUTION_DEADLINE_MS = 5_000;

type GraphQLErrorClass = new (
  message: string,
  options?: { extensions?: Record<string, unknown> },
) => GraphQLError;

/**
 * What every resolver throws once the budget is passed: one error for the whole operation,
 * with a path, so that graphql passes it on as it is instead of making a located copy, with
 * its stack trace, for each of the thousands of fields still to resolve. A plain Error, not a
 * GraphQLError: graphql refuses a GraphQLError of another copy of graphql, and the result is
 * replaced before any client sees it.
 */
class BudgetExceeded extends Error {
  readonly path: readonly (string | number)[] = [];
}

type Budget = {
  bytes: number;
  exceeded: "bytes" | "time" | null;
  stop: BudgetExceeded;
  now: () => number;
  deadline: number;
};

/** The budget of each running operation, by its context, which is one per request. */
const budgets = new WeakMap<object, Budget>();

const WRAPPED = Symbol("responseBudget");

/** The UTF-8 length of a string, as the response will carry it. */
const utf8Length = (text: string): number => {
  let length = text.length;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    // Two bytes below U+0800; three above, but a surrogate pair is four for two units.
    if (code >= 0x80) length += code < 0x800 || (code >= 0xd800 && code < 0xe000) ? 1 : 2;
  }
  return length;
};

/** About the bytes `value` adds to the JSON response. Objects add their fields as they resolve. */
const sizeOf = (value: unknown): number => {
  if (typeof value === "string") return utf8Length(value) + 2;
  if (typeof value === "number" || typeof value === "boolean") return String(value).length;
  if (value === null || value === undefined) return 4;
  if (Array.isArray(value)) {
    let size = 2;
    for (const item of value)
      size += (typeof item === "object" && item !== null ? 2 : sizeOf(item)) + 1;
    return size;
  }
  return 2;
};

/**
 * The bytes the `__typename` fields selected on each object of a field add, as an upper bound:
 * each response name with the longest type name. Kept by `info.fieldNodes`, which graphql makes
 * once per field of a document and passes to every object it resolves the field on.
 */
const typeNameBytes = new WeakMap<readonly unknown[], number>();

const typeNameBytesOf = (info: GraphQLResolveInfo, longestTypeName: number): number => {
  const known = typeNameBytes.get(info.fieldNodes);
  if (known !== undefined) return known;
  let bytes = 0;
  const expanding = new Set<string>();
  const visit = (set: SelectionSetNode | undefined) => {
    for (const selection of set?.selections ?? []) {
      if (selection.kind === "Field") {
        if (selection.name.value === "__typename")
          bytes += (selection.alias ?? selection.name).value.length + 6 + longestTypeName;
      } else if (selection.kind === "InlineFragment") {
        visit(selection.selectionSet);
      } else if (!expanding.has(selection.name.value)) {
        const fragment: FragmentDefinitionNode | undefined = info.fragments[selection.name.value];
        expanding.add(selection.name.value);
        visit(fragment?.selectionSet);
        expanding.delete(selection.name.value);
      }
    }
  };
  for (const node of info.fieldNodes) visit(node.selectionSet);
  typeNameBytes.set(info.fieldNodes, bytes);
  return bytes;
};

/** How many objects `value` holds, as graphql completes it: itself, or a list's items. */
const objectsIn = (value: unknown): number => {
  if (typeof value !== "object" || value === null) return 0;
  if (!Array.isArray(value)) return 1;
  let count = 0;
  for (const item of value) count += objectsIn(item);
  return count;
};

/** graphql's default field resolver, rewritten: each runtime has its own copy of graphql. */
const defaultResolver: GraphQLFieldResolver<unknown, unknown> = (source, args, context, info) => {
  if (typeof source !== "object" || source === null) return undefined;
  const property = (source as Record<string, unknown>)[info.fieldName];
  return typeof property === "function"
    ? (property as (...values: unknown[]) => unknown).call(source, args, context, info)
    : property;
};

/** Wraps every field of `schema` to count against the running operation's budget, once. */
const wrapSchema = (schema: GraphQLSchema): void => {
  const longestTypeName = Math.max(...Object.keys(schema.getTypeMap()).map(({ length }) => length));
  for (const type of Object.values(schema.getTypeMap())) {
    // Object types only (type names, not graphql's guards: each runtime has its own copy);
    // an interface's fields never resolve themselves.
    if (type.name.startsWith("__") || !("isTypeOf" in type) || !("getFields" in type)) continue;
    for (const field of Object.values(type.getFields())) {
      const resolve = (field.resolve ?? defaultResolver) as GraphQLFieldResolver<
        unknown,
        unknown
      > & {
        [WRAPPED]?: true;
      };
      if (resolve[WRAPPED]) continue;
      const counted: GraphQLFieldResolver<unknown, unknown> & { [WRAPPED]?: true } = (
        source,
        args,
        context,
        info,
      ) => {
        const budget =
          typeof context === "object" && context !== null ? budgets.get(context) : undefined;
        if (!budget) return resolve(source, args, context, info);
        if (budget.exceeded) throw budget.stop;
        if (budget.now() > budget.deadline) {
          budget.exceeded = "time";
          throw budget.stop;
        }
        const count = (value: unknown) => {
          budget.bytes += String(info.path.key).length + 4 + sizeOf(value);
          const typeNames = info.fieldNodes[0]?.selectionSet
            ? typeNameBytesOf(info, longestTypeName)
            : 0;
          if (typeNames > 0) budget.bytes += typeNames * objectsIn(value);
          if (budget.bytes > MAX_RESPONSE_BYTES) {
            budget.exceeded = "bytes";
            throw budget.stop;
          }
          return value;
        };
        const value = resolve(source, args, context, info);
        return value instanceof Promise ? value.then(count) : count(value);
      };
      counted[WRAPPED] = true;
      field.resolve = counted;
    }
  }
};

type BudgetOptions = {
  /** The clock, in milliseconds; tests pass their own. */
  now?: () => number;
  /**
   * What runs before the deadline starts, given the operation's context: the first request's
   * build of the snapshot, which is the runtime's work, not the document's. Its failure is the
   * resolvers' to report, so it is ignored here.
   */
  startsWhen?: (context: object) => void;
};

/**
 * Envelop plugin that stops an operation whose response passes MAX_RESPONSE_BYTES, or that is
 * still running EXECUTION_DEADLINE_MS after it started, and answers it with one error instead.
 * Pass the runtime's own `GraphQLError` class.
 */
export const useResponseBudget = (
  GraphQLErrorCtor: GraphQLErrorClass,
  { now = () => Date.now(), startsWhen }: BudgetOptions = {},
): Plugin => {
  const errors = {
    bytes: {
      message: `The response would be larger than ${MAX_RESPONSE_BYTES / 1_000_000} MB. Ask for smaller pages (\`first\`, \`last\`) or fewer fields.`,
      extensions: { code: OPERATION_LIMIT_ERROR_CODE, limit: MAX_RESPONSE_BYTES },
    },
    time: {
      message: `The query ran for more than ${EXECUTION_DEADLINE_MS / 1_000} seconds. Ask for smaller pages (\`first\`, \`last\`) or fewer fields.`,
      extensions: { code: OPERATION_LIMIT_ERROR_CODE, timeLimitMs: EXECUTION_DEADLINE_MS },
    },
  };
  return {
    onSchemaChange({ schema }) {
      wrapSchema(schema);
    },
    onExecute({ args }) {
      const context = args.contextValue;
      if (typeof context !== "object" || context === null) return;
      const start = () => {
        const budget: Budget = {
          bytes: 0,
          exceeded: null,
          stop: new BudgetExceeded("The operation passed its budget."),
          now,
          deadline: now() + EXECUTION_DEADLINE_MS,
        };
        budgets.set(context, budget);
        return {
          onExecuteDone({
            setResult,
          }: {
            setResult: (result: { errors: GraphQLError[] }) => void;
          }) {
            budgets.delete(context);
            if (budget.exceeded) {
              const { message, extensions } = errors[budget.exceeded];
              setResult({ errors: [new GraphQLErrorCtor(message, { extensions })] });
            }
          },
        };
      };
      try {
        startsWhen?.(context);
      } catch {
        // The resolvers that need what failed report it.
      }
      return start();
    },
  };
};
