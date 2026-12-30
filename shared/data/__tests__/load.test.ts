import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { type DataProblem, DataProblemsError, loadSourceData } from "../load";

const FIXTURE = join(__dirname, "fixtures", "data");

const copies: string[] = [];
afterEach(() => {
  for (const copy of copies.splice(0)) rmSync(copy, { recursive: true, force: true });
});

/** A copy of the valid fixture tree, for a test to break in one place. */
const copyFixture = () => {
  const root = mkdtempSync(join(tmpdir(), "source-data-"));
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
    loadSourceData(root);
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

describe("loadSourceData", () => {
  it("reads a valid tree into rows with their translations, keeping strings as written", () => {
    const data = loadSourceData(FIXTURE);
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

  it("reports a standard number or a date that is not in double quotes, even when YAML reads it as a string", () => {
    const root = copyFixture();
    const breedFile = "breeds/shiba-inu/breed.yaml";
    const localeFile = "breeds/shiba-inu/ja.yaml";
    replaceIn(root, breedFile, 'standardNumber: "257"', "standardNumber: 015a");
    replaceIn(root, breedFile, 'updatedAt: "2026-12-22"', "updatedAt: '2026-12-22'");
    replaceIn(root, localeFile, 'updatedAt: "2026-12-22"', "updatedAt: '2026-12-22'");
    const problems = problemsOf(root);
    expect(problems).toHaveLength(3);
    expect(problems).toEqual(
      expect.arrayContaining([
        problem(breedFile, "double quotes", lineOf(root, breedFile, "standardNumber")),
        problem(breedFile, "double quotes", lineOf(root, breedFile, "updatedAt")),
        problem(localeFile, "double quotes", lineOf(root, localeFile, "updatedAt")),
      ]),
    );
  });

  it("reports a standard number written as a number, which drops its leading zero", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/breed.yaml";
    replaceIn(root, file, 'standardNumber: "257"', "standardNumber: 015");
    expect(problemsOf(root)).toContainEqual(
      problem(file, "in quotes", lineOf(root, file, "standardNumber")),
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
    const disease = loadSourceData(FIXTURE).diseases[0];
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

  it("reports a slug a values file lists twice", () => {
    const root = copyFixture();
    const file = "attributes/roles/values.yaml";
    replaceIn(root, file, "- slug: hunting\n", "- slug: hunting\n- slug: hunting\n");
    expect(problemsOf(root)).toEqual([problem(file, "'hunting' is listed twice", 3)]);
  });

  it("reports parents that form a loop", () => {
    const root = copyFixture();
    const file = "kennel-clubs/fci/groups.yaml";
    replaceIn(
      root,
      file,
      "- slug: group-5-spitz-and-primitive-types\n",
      "- slug: group-5-spitz-and-primitive-types\n  parent: section-5-asian-spitz-and-related-breeds\n",
    );
    // Once for the loop, not once more for each row below it.
    expect(problemsOf(root)).toEqual([problem(file, "form a loop", 2)]);
  });

  it("reports an empty name as empty", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/en.yaml";
    replaceIn(root, file, "name: Shiba Inu", 'name: ""');
    expect(problemsOf(root)).toEqual([problem(file, "must not be empty", 1)]);
  });

  it("reports an attribute kind the registry does not list", () => {
    const root = copyFixture();
    cpSync(join(root, "attributes/sizes"), join(root, "attributes/weights"), { recursive: true });
    expect(problemsOf(root)).toEqual([problem("attributes/weights", "unknown attribute kind")]);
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

  it("names a required key that is missing, at the nearest written parent", () => {
    const root = copyFixture();
    replaceIn(root, "breeds/shiba-inu/en.yaml", "isHumanReviewed: true\n", "");
    replaceIn(root, "diseases/en.yaml", "    title: Patellar Luxation in Dogs\n", "");
    expect(problemsOf(root)).toEqual([
      problem(
        "diseases/en.yaml",
        "missing required 'patellar-luxation.source.title'",
        lineOf(root, "diseases/en.yaml", "source:"),
      ),
      problem("breeds/shiba-inu/en.yaml", "missing required 'isHumanReviewed'"),
    ]);
  });

  it("reports only the syntax error for a file YAML cannot parse", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/en.yaml";
    replaceIn(root, file, "name: Shiba Inu", "name: Shiba: Inu");
    expect(problemsOf(root)).toEqual([problem(file, "", lineOf(root, file, "name:"))]);
  });

  it("reports an empty value as one to fill in or leave out", () => {
    const root = copyFixture();
    const file = "breeds/akita/breed.yaml";
    replaceIn(root, file, "size: large", "size:");
    expect(problemsOf(root)).toEqual([
      problem(file, "leave the key out", lineOf(root, file, "size:")),
    ]);
  });

  it("reports a text block that is also in a file with other problems, in the same run", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/ja.yaml";
    replaceIn(root, file, "name: 柴犬\n", "");
    replaceIn(
      root,
      file,
      "history: |-\n  日本最古の犬種の一つです。",
      "history: 日本最古の犬種の一つです。",
    );
    expect(problemsOf(root)).toEqual(
      expect.arrayContaining([problem(file, "'name'"), problem(file, "literal block")]),
    );
  });

  it("reports an anchor or alias, which would hide a copied text from the checks", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/en.yaml";
    replaceIn(root, file, "description: |-", "description: &text |-");
    replaceIn(root, file, "history: |-\n  One of Japan's oldest breeds.", "history: *text");
    expect(problemsOf(root)).toContainEqual(problem(file, "anchor", lineOf(root, file, "&text")));
  });

  it("reports a key that YAML does not read as a string", () => {
    const root = copyFixture();
    const file = "attributes/sizes/en.yaml";
    replaceIn(root, file, "unknown:", "1:");
    expect(problemsOf(root)).toContainEqual(problem(file, "quote", lineOf(root, file, "1:")));
  });

  it("reports a file that starts with a byte order mark", () => {
    const root = copyFixture();
    const file = "breeds/akita/en.yaml";
    replaceIn(root, file, "name: Akita", "\uFEFFname: Akita");
    expect(problemsOf(root)).toContainEqual(problem(file, "byte order mark", 1));
  });

  it("rejects a one-line value with surrounding spaces, which would count as another name", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/en.yaml";
    replaceIn(root, file, "  - Shiba", '  - "Shiba "');
    expect(problemsOf(root)).toEqual([problem(file, "spaces", lineOf(root, file, '"Shiba "'))]);
  });

  it("rejects a text that starts or ends with spaces, which a literal block keeps", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/en.yaml";
    replaceIn(root, file, "description: |-\n  The Shiba", "description: |2-\n     The Shiba");
    replaceIn(root, file, "oldest breeds.", "oldest breeds.  ");
    const problems = problemsOf(root);
    expect(problems).toHaveLength(2);
    expect(problems).toEqual(
      expect.arrayContaining([
        problem(file, "description: must not start or end with", lineOf(root, file, "description")),
        problem(file, "history: must not start or end with", lineOf(root, file, "history")),
      ]),
    );
  });

  it("rejects a date that is not on the calendar", () => {
    const root = copyFixture();
    const file = "breeds/akita/breed.yaml";
    replaceIn(root, file, '"2026-12-20"', '"2026-13-45"');
    expect(problemsOf(root)).toEqual([problem(file, "date", lineOf(root, file, "updatedAt"))]);
  });

  it("reports a missing data folder and entries that are not part of the data", () => {
    const root = copyFixture();
    rmSync(join(root, "attributes/roles"), { recursive: true });
    mkdirSync(join(root, "breed"));
    writeFileSync(join(root, "breeds/notes.txt"), "");
    expect(problemsOf(root)).toEqual(
      expect.arrayContaining([
        problem("attributes/roles", "missing"),
        problem("breed", "unexpected"),
        problem("breeds/notes.txt", "unexpected"),
      ]),
    );
  });

  it("lists the kennel clubs in the order of their values file, not of their folders", () => {
    expect(loadSourceData(FIXTURE).kennelClubs.map((club) => club.slug)).toEqual(["fci", "akc"]);
  });

  it("reports a kennel club folder the values file lacks, and a listed club without a folder", () => {
    const root = copyFixture();
    cpSync(join(root, "kennel-clubs/fci"), join(root, "kennel-clubs/kc"), { recursive: true });
    replaceIn(root, "kennel-clubs/kc/club.yaml", "slug: fci", "slug: kc");
    writeFileSync(
      join(root, "kennel-clubs/values.yaml"),
      "- slug: fci\n- slug: akc\n- slug: jkc\n",
    );
    expect(problemsOf(root)).toEqual(
      expect.arrayContaining([
        problem("kennel-clubs/kc", "'kc'"),
        problem("kennel-clubs/values.yaml", "'jkc'", 3),
      ]),
    );
  });

  it("reports a kennel club whose country is not a value of countries", () => {
    const root = copyFixture();
    const file = "kennel-clubs/akc/club.yaml";
    replaceIn(root, file, "abbreviation: AKC\n", "abbreviation: AKC\ncountry: usa\n");
    expect(problemsOf(root)).toEqual([problem(file, "unknown country 'usa'", 3)]);
  });

  it("reports an abbreviation that another kennel club has", () => {
    const root = copyFixture();
    const file = "kennel-clubs/akc/club.yaml";
    replaceIn(root, file, "abbreviation: AKC", "abbreviation: FCI");
    expect(problemsOf(root)).toEqual([problem(file, "'FCI' is also the abbreviation of fci", 2)]);
  });

  it("reports an abbreviation that differs from another club's only in case", () => {
    const root = copyFixture();
    const file = "kennel-clubs/akc/club.yaml";
    replaceIn(root, file, "abbreviation: AKC", "abbreviation: Fci");
    expect(problemsOf(root)).toEqual([problem(file, "'Fci' is also the abbreviation of fci", 2)]);
  });

  it("reports a former slug that is the slug of a breed, which would make the link ambiguous", () => {
    const root = copyFixture();
    const file = "breeds/akita/breed.yaml";
    replaceIn(root, file, "  - akita-inu", "  - shiba-inu");
    expect(problemsOf(root)).toEqual([
      problem(file, "'shiba-inu' is the slug of a breed", lineOf(root, file, "- shiba-inu")),
    ]);
  });

  it("reports a former slug that two breeds claim", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/breed.yaml";
    replaceIn(root, file, "slug: shiba-inu", "slug: shiba-inu\nformerSlugs:\n  - akita-inu");
    expect(problemsOf(root)).toEqual([
      problem(
        file,
        "'akita-inu' is also a former slug of akita",
        lineOf(root, file, "- akita-inu"),
      ),
    ]);
  });

  it("reports a file in a breed's images folder that is not one of its pictures", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/images/side.jpg";
    writeFileSync(join(root, file), "");
    expect(problemsOf(root)).toEqual([problem(file, "unexpected file")]);
  });

  it("reports a picture that is not a PNG file", () => {
    const root = copyFixture();
    const file = "breeds/shiba-inu/images/front.png";
    writeFileSync(join(root, file), "<html>not found</html>");
    expect(problemsOf(root)).toEqual([problem(file, "PNG")]);
  });
});
