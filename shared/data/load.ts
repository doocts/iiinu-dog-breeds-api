/**
 * Reads the whole `data/` tree into memory and checks it: each file against its definition in
 * schema.ts, the slugs files point at, and that every translation is complete. Every problem is
 * collected before anything is thrown, so one run lists them all.
 */
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { z } from "zod";
import { ATTRIBUTE_KINDS, type AttributeKindName } from "../registry/attributes";
import { DEFAULT_LOCALE, LOCALES, type Locale, type LocaleCode } from "../registry/locales";
import { readPng } from "./png";
import {
  type AttributeLocaleEntry,
  type AttributeValue,
  attributeLocaleSchema,
  attributeValuesSchema,
  BREED_IMAGE_VIEWS,
  BREED_TEXT_FIELDS,
  type BreedFile,
  type BreedImageView,
  type BreedLocaleFile,
  breedLocaleSchema,
  breedSchema,
  type DiseaseLocaleEntry,
  diseaseLocaleSchema,
  diseaseValuesSchema,
  type KennelClubFile,
  type KennelClubGroupValue,
  type KennelClubLocaleFile,
  kennelClubGroupsSchema,
  kennelClubLocaleSchema,
  kennelClubSchema,
  kennelClubValuesSchema,
  type LocaleWords,
  localeWordsSchema,
  type SlugSets,
} from "./schema";
import { type DataPath, type DataProblem, type ParsedDataFile, parseDataFile } from "./yaml";

export type { DataProblem } from "./yaml";

/** A language's version of a row; a language without a file has no key. */
export type Translations<T> = Partial<Record<LocaleCode, T>>;

/**
 * A picture in the breed's `images/` folder: its file (relative to the data root), the size its
 * PNG header gives and the hash of its bytes.
 */
export type SourceBreedImage = {
  view: BreedImageView;
  file: string;
  width: number;
  height: number;
  contentHash: string;
};
export type SourceBreed = BreedFile & {
  translations: Translations<BreedLocaleFile>;
  /** In the order of BREED_IMAGE_VIEWS; a view without a file is left out. */
  images: SourceBreedImage[];
};
export type SourceAttribute = AttributeValue & { translations: Translations<AttributeLocaleEntry> };
export type SourceDisease = { slug: string; translations: Translations<DiseaseLocaleEntry> };
export type SourceKennelClubGroup = KennelClubGroupValue & {
  translations: Translations<KennelClubLocaleFile["groups"][string]>;
};
export type SourceKennelClub = KennelClubFile & {
  translations: Translations<{ name: string }>;
  groups: SourceKennelClubGroup[];
};

/** Lists keep the order of the files, which is the order (position) of the rows. */
export type SourceData = {
  breeds: SourceBreed[];
  attributes: Record<AttributeKindName, SourceAttribute[]>;
  diseases: SourceDisease[];
  kennelClubs: SourceKennelClub[];
  localeWords: Record<LocaleCode, LocaleWords>;
};

export class DataProblemsError extends Error {
  constructor(readonly problems: DataProblem[]) {
    super(
      `The data has ${problems.length} problem(s):\n${problems.map(formatDataProblem).join("\n")}`,
    );
    this.name = "DataProblemsError";
  }
}

export const formatDataProblem = (problem: DataProblem) =>
  `${problem.file}:${problem.line}:${problem.column} ${problem.message}`;

const VALUES_FILE = "values.yaml";
const DATA_FOLDERS = ["attributes", "breeds", "diseases", "kennel-clubs", "locales"];
/** Entries beside the data that the loader does not read. */
const OTHER_ROOT_ENTRIES = ["schemas", "README.md"];
const localeFileName = (locale: Locale) => `${locale.tag}.yaml`;
const defaultLocale = LOCALES.find((locale) => locale.code === DEFAULT_LOCALE) ?? LOCALES[0];

type LocaleFile<T> = { locale: Locale; value: T; parsed: ParsedDataFile; file: string };

export function loadSourceData(root: string): SourceData {
  const problems: DataProblem[] = [];
  const report = (file: string, message: string, line = 1, column = 1) =>
    problems.push({ file, line, column, message });

  const absolute = (file: string) => join(root, file);
  const exists = (file: string) => existsSync(absolute(file));
  const isDirectory = (file: string) => exists(file) && statSync(absolute(file)).isDirectory();
  const entriesOf = (folder: string) => (isDirectory(folder) ? readdirSync(absolute(folder)) : []);
  const foldersIn = (folder: string) =>
    entriesOf(folder)
      .filter((entry) => isDirectory(`${folder}/${entry}`))
      .sort();

  const read = (file: string): ParsedDataFile | undefined => {
    if (!exists(file)) return undefined;
    const parsed = parseDataFile(file, readFileSync(absolute(file), "utf8"));
    problems.push(...parsed.problems);
    return parsed;
  };

  const check = <T>(parsed: ParsedDataFile, file: string, schema: z.ZodType<T>): T | undefined => {
    // What YAML could not read would only add misleading problems about missing keys.
    if (parsed.hasSyntaxErrors) return undefined;
    const result = schema.safeParse(parsed.value, { reportInput: true });
    if (result.success) return result.data;
    for (const issue of result.error.issues) {
      const path =
        issue.code === "unrecognized_keys" ? [...issue.path, issue.keys[0] ?? ""] : issue.path;
      report(file, describeIssue(issue), ...positionArguments(parsed, path));
    }
    return undefined;
  };

  const readChecked = <T>(
    file: string,
    schema: z.ZodType<T>,
    required: boolean,
    quotedPaths: (value: unknown) => DataPath[] = () => [],
  ) => {
    const parsed = read(file);
    if (!parsed) {
      if (required) report(file, "this file is missing");
      return undefined;
    }
    if (!parsed.hasSyntaxErrors) checkDoubleQuoted(parsed, file, quotedPaths(parsed.value));
    const value = check(parsed, file, schema);
    return value === undefined ? undefined : { value, parsed };
  };

  /** Reports files that are neither an allowed name nor a language file of a known language. */
  const checkFolderEntries = (folder: string, allowed: readonly string[]) => {
    const languageFiles = LOCALES.map(localeFileName);
    for (const entry of entriesOf(folder)) {
      if (allowed.includes(entry) || languageFiles.includes(entry)) continue;
      const message = entry.endsWith(".yaml")
        ? `unknown language file '${entry}'; the languages are ${languageFiles.join(", ")}`
        : `unexpected file '${entry}'`;
      report(`${folder}/${entry}`, message);
    }
  };

  /**
   * Reads `<tag>.yaml` for each language; the default language's file is required. The texts at
   * `blockPaths` are checked before the schema, so a file with other problems still shows them.
   */
  const readLocaleFiles = <T>(
    folder: string,
    schemaFor: (locale: Locale) => z.ZodType<T>,
    blockPaths: (value: unknown) => DataPath[],
    quotedPaths: DataPath[] = [],
  ) => {
    const files: LocaleFile<T>[] = [];
    for (const locale of LOCALES) {
      const file = `${folder}/${localeFileName(locale)}`;
      const parsed = read(file);
      if (!parsed) {
        if (locale === defaultLocale) report(file, "this file is missing");
        continue;
      }
      if (!parsed.hasSyntaxErrors) {
        checkBlockTexts(parsed, file, blockPaths(parsed.value));
        checkDoubleQuoted(parsed, file, quotedPaths);
      }
      const value = check(parsed, file, schemaFor(locale));
      if (value !== undefined) files.push({ locale, file, value, parsed });
    }
    return files;
  };

  /**
   * A translation has every item the default language has, or no file at all: a half-done
   * file would show some texts in the language and silently fall back for the others.
   */
  const checkComplete = (files: LocaleFile<unknown>[], ignoredKeys: readonly string[] = []) => {
    const base = files.find((file) => file.locale === defaultLocale);
    if (!base) return;
    for (const translation of files) {
      if (translation === base) continue;
      for (const path of missingPaths(base.value, translation.value, ignoredKeys)) {
        report(
          translation.file,
          `missing '${path.join(".")}', which ${base.locale.tag}.yaml has; a language file has every item or does not exist`,
          ...positionArguments(translation.parsed, path.slice(0, -1)),
        );
      }
    }
  };

  /** Keyed language files (slug → entry) list exactly the slugs of the values file. */
  const checkSlugsMatch = (
    files: LocaleFile<Record<string, unknown>>[],
    slugs: readonly string[],
    valuesFile: string,
    keyPath: DataPath = [],
  ) => {
    const expected = new Set(slugs);
    for (const { locale, file, value, parsed } of files) {
      for (const slug of Object.keys(value)) {
        if (!expected.has(slug)) {
          report(
            file,
            `'${slug}' is not in ${valuesFile}`,
            ...positionArguments(parsed, [...keyPath, slug]),
          );
        }
      }
      // A translation missing a slug is reported by checkComplete, as any missing item is.
      if (locale !== defaultLocale) continue;
      for (const slug of slugs) {
        if (!(slug in value)) {
          report(
            file,
            `'${slug}' from ${valuesFile} has no entry`,
            ...positionArguments(parsed, keyPath),
          );
        }
      }
    }
  };

  function checkBlockTexts(parsed: ParsedDataFile, file: string, paths: DataPath[]) {
    for (const path of paths) {
      const style = parsed.scalarStyleOf(path);
      if (style === undefined) continue;
      const value = valueAt(parsed.value, path);
      if (style !== "BLOCK_LITERAL" || (typeof value === "string" && value.endsWith("\n"))) {
        report(
          file,
          `write '${path.join(".")}' as a literal block that starts with |-`,
          ...positionArguments(parsed, path),
        );
      }
    }
  }

  /**
   * Standard numbers and dates are strings that look like numbers or dates. Quoting only the
   * ones a reader would misread lets the rest drift to plain scalars, and the next edit that
   * writes `015` or a YAML 1.1 date then changes the value; one rule for all of them is safer.
   */
  function checkDoubleQuoted(parsed: ParsedDataFile, file: string, paths: DataPath[]) {
    for (const path of paths) {
      const style = parsed.scalarStyleOf(path);
      if (style === undefined || style === "QUOTE_DOUBLE") continue;
      report(
        file,
        `write '${path.join(".")}' in double quotes`,
        ...positionArguments(parsed, path),
      );
    }
  }

  const descriptionPaths =
    (prefix: string[] = []) =>
    (value: unknown): DataPath[] => {
      const entries = valueAt(value, prefix);
      return isRecord(entries)
        ? Object.keys(entries).map((slug) => [...prefix, slug, "description"])
        : [];
    };
  const breedTextPaths = () => BREED_TEXT_FIELDS.map((field) => [field]);

  if (!isDirectory(".")) {
    report(".", `the data folder ${root} does not exist`);
    throw new DataProblemsError(problems);
  }
  checkFolderNames(".", [...DATA_FOLDERS, ...OTHER_ROOT_ENTRIES], "unexpected entry");
  for (const folder of DATA_FOLDERS) {
    if (!isDirectory(folder)) report(folder, "this folder is missing");
  }

  // Attributes, diseases and kennel clubs come first: breeds point at their slugs.
  const slugSets: Record<string, Set<string>> = {};

  checkFolderNames(
    "attributes",
    ATTRIBUTE_KINDS.map(({ kind }) => kind),
    "unknown attribute kind",
  );
  const attributes = {} as Record<AttributeKindName, SourceAttribute[]>;
  for (const { kind } of ATTRIBUTE_KINDS) {
    const folder = `attributes/${kind}`;
    attributes[kind] = [];
    slugSets[kind] = new Set();
    if (!isDirectory(folder)) {
      report(folder, "this folder is missing");
      continue;
    }
    checkFolderEntries(folder, [VALUES_FILE]);
    const valuesFile = `${folder}/${VALUES_FILE}`;
    const parsedValues = read(valuesFile);
    if (!parsedValues) {
      report(valuesFile, "this file is missing");
      continue;
    }
    slugSets[kind] = slugsWritten(parsedValues.value);
    const values = check(parsedValues, valuesFile, attributeValuesSchema(kind));
    const locales = readLocaleFiles(
      folder,
      (locale) => attributeLocaleSchema(kind, locale.code),
      descriptionPaths(),
    );
    checkSlugsMatch(locales, [...slugSets[kind]], valuesFile);
    checkComplete(locales);
    attributes[kind] = (values ?? []).map((value) => ({
      ...value,
      translations: translationsOf(locales, (entries) => entries[value.slug]),
    }));
  }

  let diseases: SourceDisease[] = [];
  slugSets.diseases = new Set();
  if (isDirectory("diseases")) {
    checkFolderEntries("diseases", [VALUES_FILE]);
    const valuesFile = `diseases/${VALUES_FILE}`;
    const parsedValues = read(valuesFile);
    if (!parsedValues) report(valuesFile, "this file is missing");
    else {
      slugSets.diseases = slugsWritten(parsedValues.value);
      const values = check(parsedValues, valuesFile, diseaseValuesSchema) ?? [];
      const locales = readLocaleFiles(
        "diseases",
        (locale) => diseaseLocaleSchema(locale.code),
        descriptionPaths(),
      );
      checkSlugsMatch(locales, [...slugSets.diseases], valuesFile);
      // A source is cited in the language it is written in; no language must copy another's.
      checkComplete(locales, ["source"]);
      diseases = values.map(({ slug }) => ({
        slug,
        translations: translationsOf(locales, (entries) => entries[slug]),
      }));
    }
  }

  const kennelClubs: SourceKennelClub[] = [];
  const clubsFile = `kennel-clubs/${VALUES_FILE}`;
  checkFolderNames("kennel-clubs", [VALUES_FILE, ...foldersIn("kennel-clubs")], "unexpected file");
  const parsedClubs = read(clubsFile);
  if (!parsedClubs && isDirectory("kennel-clubs")) report(clubsFile, "this file is missing");
  if (parsedClubs) check(parsedClubs, clubsFile, kennelClubValuesSchema);
  const listedClubs = [...slugsWritten(parsedClubs?.value)];
  slugSets["kennel-clubs"] = new Set(listedClubs);
  const clubFolders = foldersIn("kennel-clubs");
  for (const club of clubFolders) {
    if (!listedClubs.includes(club)) {
      report(`kennel-clubs/${club}`, `'${club}' is not in ${clubsFile}`);
    }
  }
  listedClubs.forEach((club, index) => {
    if (!clubFolders.includes(club) && parsedClubs) {
      report(
        clubsFile,
        `'${club}' has no folder kennel-clubs/${club}`,
        ...positionArguments(parsedClubs, [index]),
      );
    }
  });
  /** The club that has each abbreviation: an abbreviation names one club. */
  const abbreviationOwners = new Map<string, string>();
  for (const club of listedClubs.filter((listed) => clubFolders.includes(listed))) {
    const folder = `kennel-clubs/${club}`;
    checkFolderEntries(folder, ["club.yaml", "groups.yaml"]);
    const clubFile = readChecked(`${folder}/club.yaml`, kennelClubSchema, true);
    if (clubFile && clubFile.value.slug !== club) {
      report(
        `${folder}/club.yaml`,
        `slug '${clubFile.value.slug}' differs from the folder name '${club}'`,
        ...positionArguments(clubFile.parsed, ["slug"]),
      );
    }
    const abbreviation = clubFile?.value.abbreviation;
    if (clubFile && abbreviation !== undefined) {
      // Compared without case, as slugs are (they are lowercase only): "AKC" and "Akc" would
      // name one club to a reader.
      const key = abbreviation.toLowerCase();
      const owner = abbreviationOwners.get(key);
      if (owner === undefined) abbreviationOwners.set(key, club);
      else
        report(
          `${folder}/club.yaml`,
          `'${abbreviation}' is also the abbreviation of ${owner}`,
          ...positionArguments(clubFile.parsed, ["abbreviation"]),
        );
    }
    const country = clubFile?.value.country;
    if (clubFile && country !== undefined && !slugSets.countries?.has(country)) {
      report(
        `${folder}/club.yaml`,
        `unknown country '${country}'; see data/attributes/countries/values.yaml`,
        ...positionArguments(clubFile.parsed, ["country"]),
      );
    }
    const groupsFile = `${folder}/groups.yaml`;
    const parsedGroups = read(groupsFile);
    if (!parsedGroups) report(groupsFile, "this file is missing");
    const groupSlugs = slugsWritten(parsedGroups?.value);
    slugSets[`kennel-clubs/${club}`] = groupSlugs;
    const groups = parsedGroups ? check(parsedGroups, groupsFile, kennelClubGroupsSchema) : [];
    const locales = readLocaleFiles(
      folder,
      () => kennelClubLocaleSchema,
      descriptionPaths(["groups"]),
    );
    checkSlugsMatch(
      locales.map((file) => ({ ...file, value: file.value.groups })),
      [...groupSlugs],
      groupsFile,
      ["groups"],
    );
    checkComplete(locales);
    if (clubFile) {
      kennelClubs.push({
        ...clubFile.value,
        translations: translationsOf(locales, ({ name }) => ({ name })),
        groups: (groups ?? []).map((group) => ({
          ...group,
          translations: translationsOf(locales, (file) => file.groups[group.slug]),
        })),
      });
    }
  }

  /** The pictures in `folder`; any other file there is a problem. */
  const readImages = (folder: string): SourceBreedImage[] => {
    const imageFile = (view: BreedImageView) => `${view}.png`;
    const expected = BREED_IMAGE_VIEWS.map(imageFile);
    for (const entry of entriesOf(folder)) {
      if (!expected.includes(entry)) {
        report(
          `${folder}/${entry}`,
          `unexpected file '${entry}'; the pictures are ${expected.join(", ")}`,
        );
      }
    }
    return BREED_IMAGE_VIEWS.flatMap((view) => {
      const file = `${folder}/${imageFile(view)}`;
      if (!exists(file)) return [];
      const picture = readPng(absolute(file));
      if (!picture) {
        report(file, "this is not a PNG file");
        return [];
      }
      return [{ view, file, ...picture }];
    });
  };

  const breeds: SourceBreed[] = [];
  /** Where each breed's formerSlugs are written, to check them against every breed. */
  const formerSlugLists: {
    breed: string;
    file: string;
    parsed: ParsedDataFile;
    slugs: string[];
  }[] = [];
  const breedFileSchema = breedSchema(slugSets);
  checkFolderNames("breeds", foldersIn("breeds"), "unexpected file");
  for (const folderName of foldersIn("breeds")) {
    const folder = `breeds/${folderName}`;
    checkFolderEntries(folder, ["breed.yaml", "images"]);
    const breedFile = readChecked(`${folder}/breed.yaml`, breedFileSchema, true, (value) => {
      const recognitions = isRecord(value) ? value.recognitions : undefined;
      return [
        ["updatedAt"],
        ...(Array.isArray(recognitions)
          ? recognitions.map((_, index) => ["recognitions", index, "standardNumber"])
          : []),
      ];
    });
    if (breedFile && breedFile.value.slug !== folderName) {
      report(
        `${folder}/breed.yaml`,
        `slug '${breedFile.value.slug}' differs from the folder name '${folderName}'`,
        ...positionArguments(breedFile.parsed, ["slug"]),
      );
    }
    const locales = readLocaleFiles(
      folder,
      (locale) => breedLocaleSchema(locale.code),
      breedTextPaths,
      [["updatedAt"]],
    );
    checkComplete(locales);
    const images = readImages(`${folder}/images`);
    if (breedFile) {
      breeds.push({
        ...breedFile.value,
        translations: translationsOf(locales, (file) => file),
        images,
      });
      formerSlugLists.push({
        breed: breedFile.value.slug,
        file: `${folder}/breed.yaml`,
        parsed: breedFile.parsed,
        slugs: breedFile.value.formerSlugs,
      });
    }
  }

  // A former slug sends its links to one breed: it cannot be a breed's slug or another's former.
  const breedSlugs = new Set(breeds.map((breed) => breed.slug));
  const formerSlugOwners = new Map<string, string>();
  for (const { breed, file, parsed, slugs } of formerSlugLists) {
    slugs.forEach((former, index) => {
      const position = positionArguments(parsed, ["formerSlugs", index]);
      const owner = formerSlugOwners.get(former);
      if (breedSlugs.has(former)) {
        report(
          file,
          `'${former}' is the slug of a breed, so it cannot be a former slug`,
          ...position,
        );
      } else if (owner !== undefined) {
        report(file, `'${former}' is also a former slug of ${owner}`, ...position);
      } else {
        formerSlugOwners.set(former, breed);
      }
    });
  }

  checkFolderEntries("locales", []);
  const localeWords = {} as Record<LocaleCode, LocaleWords>;
  for (const locale of LOCALES) {
    const words = readChecked(`locales/${localeFileName(locale)}`, localeWordsSchema, true);
    if (words) localeWords[locale.code] = words.value;
  }

  if (problems.length > 0) throw new DataProblemsError(problems);
  return { breeds, attributes, diseases, kennelClubs, localeWords };

  function checkFolderNames(folder: string, known: readonly string[], label: string) {
    for (const entry of entriesOf(folder)) {
      const path = folder === "." ? entry : `${folder}/${entry}`;
      if (!known.includes(entry)) report(path, `${label} '${entry}'`);
    }
  }
}

/**
 * The slugs the values files list, read without checking anything else, so that the JSON
 * Schemas can be made from data that still has problems. A kind without a file is left out.
 */
export function readSlugSets(root: string): SlugSets {
  const slugSets: Record<string, Set<string>> = {};
  const readSlugs = (key: string, file: string) => {
    const path = join(root, file);
    if (existsSync(path))
      slugSets[key] = slugsWritten(parseDataFile(file, readFileSync(path, "utf8")).value);
  };
  for (const { kind } of ATTRIBUTE_KINDS) readSlugs(kind, `attributes/${kind}/${VALUES_FILE}`);
  readSlugs("diseases", `diseases/${VALUES_FILE}`);
  readSlugs("kennel-clubs", `kennel-clubs/${VALUES_FILE}`);
  for (const club of slugSets["kennel-clubs"] ?? []) {
    readSlugs(`kennel-clubs/${club}`, `kennel-clubs/${club}/groups.yaml`);
  }
  return slugSets;
}

/** The issue's message with the key it is about, and what to do where zod's words do not say. */
function describeIssue(issue: z.core.$ZodIssue): string {
  const path = issue.path.join(".");
  if (issue.code === "invalid_type" && issue.input === undefined) {
    return `missing required '${path}'`;
  }
  const prefix = path === "" ? "" : `${path}: `;
  if (issue.input === null) return `${prefix}the value is empty; write one or leave the key out`;
  if (
    issue.code === "invalid_type" &&
    issue.expected === "string" &&
    (typeof issue.input === "number" || typeof issue.input === "boolean")
  ) {
    return `${prefix}${issue.message}; write the value in quotes to keep it as written`;
  }
  return `${prefix}${issue.message}`;
}

function positionArguments(parsed: ParsedDataFile, path: DataPath): [number, number] {
  const { line, column } = parsed.positionOf(path);
  return [line, column];
}

/** The slugs a values file lists, read even when the file has other problems. */
function slugsWritten(value: unknown): Set<string> {
  if (!Array.isArray(value)) return new Set();
  return new Set(
    value
      .map((row) =>
        typeof row === "object" && row !== null ? (row as { slug?: unknown }).slug : undefined,
      )
      .filter((slug): slug is string => typeof slug === "string"),
  );
}

function translationsOf<T, R>(
  files: LocaleFile<T>[],
  pick: (value: T) => R | undefined,
): Translations<R> {
  const translations: Translations<R> = {};
  for (const file of files) {
    const picked = pick(file.value);
    if (picked !== undefined) translations[file.locale.code] = picked;
  }
  return translations;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function missingPaths(
  base: unknown,
  translation: unknown,
  ignoredKeys: readonly string[],
  path: string[] = [],
): string[][] {
  if (!isRecord(base) || !isRecord(translation)) return [];
  return Object.keys(base).flatMap((key) => {
    if (ignoredKeys.includes(key)) return [];
    if (!(key in translation)) return [[...path, key]];
    return missingPaths(base[key], translation[key], ignoredKeys, [...path, key]);
  });
}

function valueAt(value: unknown, path: DataPath): unknown {
  let current = value;
  for (const segment of path) {
    if (!isRecord(current)) return undefined;
    current = current[segment as string];
  }
  return current;
}
