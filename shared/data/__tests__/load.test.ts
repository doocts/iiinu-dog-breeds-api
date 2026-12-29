import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type DataProblem, DataProblemsError, loadSeedData } from "../load";

const FIXTURE = join(__dirname, "fixtures", "data");

const copies: string[] = [];
afterEach(() => {
  for (const copy of copies.splice(0)) rmSync(copy, { recursive: true, force: true });
});

/** A copy of the valid fixture tree, for a test to break in one place. */
const copyFixture = () => {
  const root = mkdtempSync(join(tmpdir(), "seed-data-"));
  copies.push(root);
  cpSync(FIXTURE, root, { recursive: true });
  return root;
};

const replaceIn = (root: string, file: string, from: string, to: string) => {
  const path = join(root, file);
  const text = readFileSync(path, "utf8");
  if (!text.includes(from)) throw new Error(`${file} has no '${from}'`);
  writeFileSync(path, text.replace(from, to));
};

const lineOf = (root: string, file: string, text: string) =>
  readFileSync(join(root, file), "utf8")
    .split("\n")
    .findIndex((line) => line.includes(text)) + 1;

const problemsOf = (root: string): DataProblem[] => {
  try {
    loadSeedData(root);
    return [];
  } catch (error) {
    if (error instanceof DataProblemsError) return error.problems;
    throw error;
  }
};

const problem = (file: string, message: string, line?: number) =>
  expect.objectContaining({
    file,
    message: expect.stringContaining(message),
    ...(line === undefined ? {} : { line }),
  });

describe("loadSeedData", () => {
  it("reads a valid tree into rows with their translations, keeping strings as written", () => {
    const data = loadSeedData(FIXTURE);
    const shiba = data.breeds.find((breed) => breed.slug === "shiba-inu");
    expect(shiba?.translations.ja?.reading).toBe("シバイヌ");
    expect(shiba?.recognitions[0]?.standardNumber).toBe("257");
    expect(data.attributes.countries.find((country) => country.slug === "norway")?.isoCode).toBe(
      "NO",
    );
  });

  it("reports an unquoted value that a YAML 1.1 reader parses as a boolean", () => {
    const root = copyFixture();
    const file = "attributes/countries/values.yaml";
    replaceIn(root, file, 'isoCode: "NO"', "isoCode: NO");
    expect(problemsOf(root)).toContainEqual(problem(file, "quotes", lineOf(root, file, "NO")));
  });

  it("reports a standard number written as a number, which drops its leading zero", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/breed.yaml";
    replaceIn(root, file, 'standardNumber: "257"', "standardNumber: 015");
    expect(problemsOf(root)).toContainEqual(
      problem(file, "string", lineOf(root, file, "standardNumber")),
    );
  });

  it("reports a text written on one line, where a ' #' would cut it short", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/en.yaml";
    replaceIn(
      root,
      file,
      "description: |-\n  The Shiba Inu is a small Japanese breed.",
      "description: The Shiba Inu is a small breed # from Japan",
    );
    expect(problemsOf(root)).toContainEqual(
      problem(file, "literal block", lineOf(root, file, "description")),
    );
  });

  it("reports a comment after a value and accepts a comment on its own line", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/breed.yaml";
    replaceIn(root, file, "size: small", "# Measured at the withers.\nsize: small # by weight");
    expect(problemsOf(root)).toEqual([problem(file, "comment", lineOf(root, file, "# by weight"))]);
  });

  it("reports a key written twice", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/breed.yaml";
    replaceIn(root, file, "size: small", "size: small\nsize: large");
    expect(problemsOf(root)).toContainEqual(
      problem(file, "unique", lineOf(root, file, "size: large")),
    );
  });

  it("reports a language file named after no registered language", () => {
    const root = copyFixture();
    cpSync(join(root, "breeds/shiba-inu/ja.yaml"), join(root, "breeds/shiba-inu/jp.yaml"));
    expect(problemsOf(root)).toContainEqual(
      problem("breeds/shiba-inu/jp.yaml", "unknown language"),
    );
  });

  it("reports a breed without an English file", () => {
    const root = copyFixture();
    rmSync(join(root, "breeds/akita/en.yaml"));
    expect(problemsOf(root)).toContainEqual(problem("breeds/akita/en.yaml", "missing"));
  });

  it("reports a translation that lacks a text the English file has", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/ja.yaml";
    replaceIn(root, file, "history: |-\n  日本最古の犬種の一つです。\n", "");
    expect(problemsOf(root)).toContainEqual(problem(file, "'history'"));
  });

  it("accepts a disease whose translation cites no source though English does", () => {
    const disease = loadSeedData(FIXTURE).diseases[0];
    expect(disease?.translations.en?.source).toBeDefined();
    expect(disease?.translations.ja).toBeDefined();
    expect(disease?.translations.ja?.source).toBeUndefined();
  });

  it("reports an attribute translation with a slug the values file lacks", () => {
    const root = copyFixture();
    const file = "attributes/sizes/ja.yaml";
    replaceIn(root, file, "large:", "giant:");
    expect(problemsOf(root)).toEqual(
      expect.arrayContaining([
        problem(file, "'giant'", lineOf(root, file, "giant:")),
        problem(file, "'large'"),
      ]),
    );
  });

  it("reports a breed whose slug differs from its folder name", () => {
    const root = copyFixture();
    const file = "breeds/akita/breed.yaml";
    replaceIn(root, file, "slug: akita", "slug: akita-inu");
    expect(problemsOf(root)).toContainEqual(problem(file, "folder", 1));
  });

  it("reports a parent that is not a value of the same kind", () => {
    const root = copyFixture();
    const file = "attributes/countries/values.yaml";
    replaceIn(root, file, "parent: asia-continent", "parent: asia");
    expect(problemsOf(root)).toContainEqual(
      problem(file, "'asia'", lineOf(root, file, "parent: asia")),
    );
  });

  it("reports every problem in the tree, not only the first", () => {
    const root = copyFixture();
    replaceIn(root, "breeds/shiba-inu/breed.yaml", "- black", "- creme");
    replaceIn(root, "breeds/akita/breed.yaml", "size: large", "size: huge");
    expect(problemsOf(root)).toEqual([
      problem("breeds/akita/breed.yaml", "'huge'"),
      problem("breeds/shiba-inu/breed.yaml", "'creme'"),
    ]);
  });
});
