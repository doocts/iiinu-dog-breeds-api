/**
 * The built dataset as one file, which the Worker bundles (worker/scripts/build-dataset.ts).
 * Node only.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { loadSourceData } from "../data/load";
import { buildDataset } from "./build";
import type { Dataset } from "./rows";

/** The file's text: the same dataset always gives the same bytes. */
export const serializeDataset = ({ version, builtAt, rows }: Dataset): string =>
  JSON.stringify({ version, builtAt, rows });

/** The version and build time of the dataset in `file`, or null when it holds none. */
export const readDatasetHeader = (file: string): Pick<Dataset, "version" | "builtAt"> | null => {
  if (!existsSync(file)) return null;
  try {
    const { version, builtAt } = JSON.parse(readFileSync(file, "utf8")) as Dataset;
    return { version, builtAt };
  } catch {
    // A file cut short (an interrupted write) is no dataset: build it again.
    return null;
  }
};

/**
 * Builds the dataset of the data in `dataRoot` and writes it to `file`, unless the file already
 * holds that version: then the file, and the build time it records, stay as they are. Throws
 * with every problem of the data, so a run never leaves the previous data in place silently.
 */
export const writeDatasetFile = (
  dataRoot: string,
  file: string,
  now: Date = new Date(),
): Pick<Dataset, "version" | "builtAt"> & { written: boolean } => {
  const dataset = buildDataset(loadSourceData(dataRoot), now);
  const existing = readDatasetHeader(file);
  if (existing?.version === dataset.version) return { ...existing, written: false };
  mkdirSync(dirname(file), { recursive: true });
  // Written beside the file and renamed over it, so a bundler or a second build never reads a
  // file cut short.
  const partial = `${file}.${process.pid}.partial`;
  writeFileSync(partial, serializeDataset(dataset));
  renameSync(partial, file);
  return { version: dataset.version, builtAt: dataset.builtAt, written: true };
};
