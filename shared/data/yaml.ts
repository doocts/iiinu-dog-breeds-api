/**
 * Reads one data file with the rules that keep YAML unambiguous: YAML 1.2, unique keys, no
 * value that a YAML 1.1 reader (PyYAML, older tools) would read differently, and no comment
 * after a value on the same line.
 */
import {
  Composer,
  type Document,
  isAlias,
  isMap,
  isScalar,
  isSeq,
  LineCounter,
  type Node,
  Parser,
  visit,
  type YAMLError,
} from "yaml";

export type DataProblem = { file: string; line: number; column: number; message: string };

export type DataPath = readonly PropertyKey[];

export type Position = { line: number; column: number };

export type ParsedDataFile = {
  value: unknown;
  problems: DataProblem[];
  /** YAML could not read the file as written; its value says nothing reliable about the data. */
  hasSyntaxErrors: boolean;
  /** Where the value at `path` is written; for a missing value, the nearest written parent. */
  positionOf(path: DataPath): Position;
  /** The scalar style at `path` (`BLOCK_LITERAL`, `PLAIN` …), or undefined if not a scalar. */
  scalarStyleOf(path: DataPath): string | undefined;
};

const OPTIONS = {
  version: "1.2",
  uniqueKeys: true,
  // Values that a YAML 1.1 reader parses as something else (NO, yes, 2026-12-22) become
  // warnings, and every warning is a problem.
  compat: "yaml-1.1",
  prettyErrors: false,
} as const;

export function parseDataFile(path: string, text: string): ParsedDataFile {
  const lineCounter = new LineCounter();
  const tokens = [...new Parser(lineCounter.addNewLine).parse(text)];
  const documents = [...new Composer(OPTIONS).compose(tokens, true, text.length)];
  const document = documents[0];
  const positionAt = (offset: number): Position => {
    const { line, col } = lineCounter.linePos(offset);
    return { line, column: col };
  };
  const problemAt = (offset: number, message: string): DataProblem => ({
    file: path,
    ...positionAt(offset),
    message,
  });

  const problems: DataProblem[] = [];
  for (const parsed of documents) {
    for (const error of [...parsed.errors, ...parsed.warnings]) {
      problems.push(problemAt(error.pos[0], messageOf(error)));
    }
  }
  if (documents.length > 1) {
    const second = documents[1]?.range[0] ?? 0;
    problems.push(problemAt(second, "a data file holds one document; remove the extra ---"));
  }
  if (text.startsWith("\uFEFF")) {
    problems.push(problemAt(0, "remove the byte order mark (BOM) at the start of the file"));
  }
  if (document) {
    visit(document, {
      Node(_, node) {
        if (isAlias(node) || node.anchor) {
          problems.push(
            problemAt(
              node.range?.[0] ?? 0,
              "anchors and aliases are not used in the data; write the value out in full",
            ),
          );
        }
      },
      Pair(_, pair) {
        if (!isScalar(pair.key) || typeof pair.key.value !== "string") {
          problems.push(
            problemAt(
              rangeStart(pair.key) ?? 0,
              "put the key in quotes; YAML reads it as something other than a string",
            ),
          );
        }
      },
    });
  }
  for (const offset of trailingCommentOffsets(tokens, text)) {
    problems.push(
      problemAt(offset, "write a comment on its own line, not after a value on the same line"),
    );
  }

  const nodeAt = (dataPath: DataPath) => findNode(document, dataPath);
  return {
    value: document?.toJS() ?? null,
    problems,
    hasSyntaxErrors: documents.length > 1 || documents.some((parsed) => parsed.errors.length > 0),
    positionOf: (dataPath) => positionAt(nodeAt(dataPath).offset),
    scalarStyleOf: (dataPath) => {
      const found = nodeAt(dataPath);
      return found.isExact && isScalar(found.node) ? found.node.type : undefined;
    },
  };
}

function messageOf(error: YAMLError): string {
  if (error.code === "TAG_RESOLVE_FAILED" && error.message.startsWith("Value may be parsed")) {
    return `${error.message}; put the value in quotes so every YAML reader sees the same value`;
  }
  if (error.code === "TAG_RESOLVE_FAILED") {
    return `${error.message}; tags are not used in the data, so write the value without one`;
  }
  return error.message;
}

/**
 * Walks the parse tree for comment tokens. A comment that follows other text on its line hides
 * the end of a plain value (`text # note` reads as `text`), so only whole-line comments pass.
 */
function trailingCommentOffsets(tokens: unknown[], text: string): number[] {
  const offsets: number[] = [];
  const visit = (token: unknown): void => {
    if (Array.isArray(token)) {
      for (const item of token) visit(item);
      return;
    }
    if (typeof token !== "object" || token === null) return;
    const record = token as Record<string, unknown>;
    if (record.type === "comment" && typeof record.offset === "number") {
      const lineStart = text.lastIndexOf("\n", record.offset - 1) + 1;
      if (text.slice(lineStart, record.offset).trim() !== "") offsets.push(record.offset);
      return;
    }
    for (const value of Object.values(record)) visit(value);
  };
  visit(tokens);
  return offsets;
}

type FoundNode = { node: unknown; offset: number; isExact: boolean };

function findNode(document: Document | undefined, path: DataPath): FoundNode {
  let node: unknown = document?.contents;
  let offset = rangeStart(node) ?? 0;
  for (const segment of path) {
    if (isMap(node)) {
      const pair = node.items.find(
        (item) => isScalar(item.key) && String(item.key.value) === String(segment),
      );
      if (!pair) return { node, offset, isExact: false };
      // Point at the key: a block value starts on the next line, away from its name.
      offset = rangeStart(pair.key) ?? offset;
      node = pair.value;
    } else if (isSeq(node) && typeof segment === "number" && node.items[segment] !== undefined) {
      node = node.items[segment];
      offset = rangeStart(node) ?? offset;
    } else {
      return { node, offset, isExact: false };
    }
  }
  return { node, offset, isExact: true };
}

function rangeStart(node: unknown): number | undefined {
  return (node as Node | null | undefined)?.range?.[0];
}
