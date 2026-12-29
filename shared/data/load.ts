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
import {
  type AttributeLocaleEntry,
  type AttributeValue,
  attributeLocaleSchema,
  attributeValuesSchema,
  BREED_TEXT_FIELDS,
  type BreedFile,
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
  type LocaleWords,
  localeWordsSchema,
  type SlugSets,
} from "./schema";
import { type DataPath, type DataProblem, type ParsedDataFile, parseDataFile } from "./yaml";

export type { DataProblem } from "./yaml";

/** A language's version of a row; a language without a file has no key. */
export type Translations<T> = Partial<Record<LocaleCode, T>>;

export type SeedBreed = BreedFile & { translations: Translations<BreedLocaleFile> };
export type SeedAttribute = AttributeValue & { translations: Translations<AttributeLocaleEntry> };
export type SeedDisease = { slug: string; translations: Translations<DiseaseLocaleEntry> };
export type SeedKennelClubGroup = KennelClubGroupValue & {
  translations: Translations<KennelClubLocaleFile["groups"][string]>;
};
export type SeedKennelClub = KennelClubFile & {
  translations: Translations<{ name: string }>;
  groups: SeedKennelClubGroup[];
};

/** Lists keep the order of the files, which is the order (position) of the rows. */
export type SeedData = {
  breeds: SeedBreed[];
  attributes: Record<AttributeKindName, SeedAttribute[]>;
  diseases: SeedDisease[];
  kennelClubs: SeedKennelClub[];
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
const localeFileName = (locale: Locale) => `${locale.tag}.yaml`;
const defaultLocale = LOCALES.find((locale) => locale.code === DEFAULT_LOCALE) ?? LOCALES[0];

type LocaleFile<T> = { locale: Locale; value: T; parsed: ParsedDataFile; file: string };

export function loadSeedData(root: string): SeedData {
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
    const result = schema.safeParse(parsed.value);
    if (result.success) return result.data;
    for (const issue of result.error.issues) {
      const path =
        issue.code === "unrecognized_keys" ? [...issue.path, issue.keys[0] ?? ""] : issue.path;
      report(file, issue.message, ...positionArguments(parsed, path));
    }
    return undefined;
  };

  const readChecked = <T>(file: string, schema: z.ZodType<T>, required: boolean) => {
    const parsed = read(file);
    if (!parsed) {
      if (required) report(file, "this file is missing");
      return undefined;
    }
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

  /** Reads `<tag>.yaml` for each language; the default language's file is required. */
  const readLocaleFiles = <T>(folder: string, schemaFor: (locale: Locale) => z.ZodType<T>) => {
    const files: LocaleFile<T>[] = [];
    for (const locale of LOCALES) {
      const file = `${folder}/${localeFileName(locale)}`;
      const checked = readChecked(file, schemaFor(locale), locale === defaultLocale);
      if (checked) files.push({ locale, file, ...checked });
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

  const checkBlockTexts = (file: LocaleFile<unknown>, paths: DataPath[]) => {
    for (const path of paths) {
      const style = file.parsed.scalarStyleOf(path);
      if (style === undefined) continue;
      const value = valueAt(file.value, path);
      if (style !== "BLOCK_LITERAL" || (typeof value === "string" && value.endsWith("\n"))) {
        report(
          file.file,
          `write '${path.join(".")}' as a literal block that starts with |-`,
          ...positionArguments(file.parsed, path),
        );
      }
    }
  };

  const descriptionPaths = (entries: Record<string, unknown>, prefix: DataPath = []) =>
    Object.keys(entries).map((slug) => [...prefix, slug, "description"]);

  // Attributes, diseases and kennel clubs come first: breeds point at their slugs.
  const slugSets: Record<string, Set<string>> = {};

  checkFolderNames(
    "attributes",
    ATTRIBUTE_KINDS.map(({ kind }) => kind),
    "unknown attribute kind",
  );
  const attributes = {} as Record<AttributeKindName, SeedAttribute[]>;
  for (const { kind } of ATTRIBUTE_KINDS) {
    const folder = `attributes/${kind}`;
    attributes[kind] = [];
    slugSets[kind] = new Set();
    if (!isDirectory(folder)) continue;
    checkFolderEntries(folder, [VALUES_FILE]);
    const valuesFile = `${folder}/${VALUES_FILE}`;
    const parsedValues = read(valuesFile);
    if (!parsedValues) {
      report(valuesFile, "this file is missing");
      continue;
    }
    slugSets[kind] = slugsWritten(parsedValues.value);
    const values = check(parsedValues, valuesFile, attributeValuesSchema(kind));
    const locales = readLocaleFiles(folder, (locale) => attributeLocaleSchema(kind, locale.code));
    checkSlugsMatch(locales, [...slugSets[kind]], valuesFile);
    checkComplete(locales);
    for (const file of locales) checkBlockTexts(file, descriptionPaths(file.value));
    attributes[kind] = (values ?? []).map((value) => ({
      ...value,
      translations: translationsOf(locales, (entries) => entries[value.slug]),
    }));
  }

  let diseases: SeedDisease[] = [];
  slugSets.diseases = new Set();
  if (isDirectory("diseases")) {
    checkFolderEntries("diseases", [VALUES_FILE]);
    const valuesFile = `diseases/${VALUES_FILE}`;
    const parsedValues = read(valuesFile);
    if (!parsedValues) report(valuesFile, "this file is missing");
    else {
      slugSets.diseases = slugsWritten(parsedValues.value);
      const values = check(parsedValues, valuesFile, diseaseValuesSchema) ?? [];
      const locales = readLocaleFiles("diseases", (locale) => diseaseLocaleSchema(locale.code));
      checkSlugsMatch(locales, [...slugSets.diseases], valuesFile);
      // A source is cited in the language it is written in; no language must copy another's.
      checkComplete(locales, ["source"]);
      for (const file of locales) checkBlockTexts(file, descriptionPaths(file.value));
      diseases = values.map(({ slug }) => ({
        slug,
        translations: translationsOf(locales, (entries) => entries[slug]),
      }));
    }
  }

  const kennelClubs: SeedKennelClub[] = [];
  slugSets["kennel-clubs"] = new Set();
  for (const club of foldersIn("kennel-clubs")) {
    const folder = `kennel-clubs/${club}`;
    slugSets["kennel-clubs"].add(club);
    checkFolderEntries(folder, ["club.yaml", "groups.yaml"]);
    const clubFile = readChecked(`${folder}/club.yaml`, kennelClubSchema, true);
    if (clubFile && clubFile.value.slug !== club) {
      report(
        `${folder}/club.yaml`,
        `slug '${clubFile.value.slug}' differs from the folder name '${club}'`,
        ...positionArguments(clubFile.parsed, ["slug"]),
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
    const locales = readLocaleFiles(folder, () => kennelClubLocaleSchema);
    checkSlugsMatch(
      locales.map((file) => ({ ...file, value: file.value.groups })),
      [...groupSlugs],
      groupsFile,
      ["groups"],
    );
    checkComplete(locales);
    for (const file of locales) {
      checkBlockTexts(file, descriptionPaths(file.value.groups, ["groups"]));
    }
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

  const breeds: SeedBreed[] = [];
  const breedFileSchema = breedSchema(slugSets);
  for (const folderName of foldersIn("breeds")) {
    const folder = `breeds/${folderName}`;
    checkFolderEntries(folder, ["breed.yaml", "images"]);
    const breedFile = readChecked(`${folder}/breed.yaml`, breedFileSchema, true);
    if (breedFile && breedFile.value.slug !== folderName) {
      report(
        `${folder}/breed.yaml`,
        `slug '${breedFile.value.slug}' differs from the folder name '${folderName}'`,
        ...positionArguments(breedFile.parsed, ["slug"]),
      );
    }
    const locales = readLocaleFiles(folder, (locale) => breedLocaleSchema(locale.code));
    checkComplete(locales);
    for (const file of locales)
      checkBlockTexts(
        file,
        BREED_TEXT_FIELDS.map((field) => [field]),
      );
    if (breedFile) {
      breeds.push({ ...breedFile.value, translations: translationsOf(locales, (file) => file) });
    }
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
      if (!known.includes(entry)) report(`${folder}/${entry}`, `${label} '${entry}'`);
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
  const clubsFolder = join(root, "kennel-clubs");
  if (existsSync(clubsFolder)) {
    const clubs = readdirSync(clubsFolder).filter((entry) =>
      statSync(join(clubsFolder, entry)).isDirectory(),
    );
    slugSets["kennel-clubs"] = new Set(clubs);
    for (const club of clubs) readSlugs(`kennel-clubs/${club}`, `kennel-clubs/${club}/groups.yaml`);
  }
  return slugSets;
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
