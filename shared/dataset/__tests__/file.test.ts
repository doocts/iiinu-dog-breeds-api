import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { DataProblemsError, loadSourceData } from "../../data/load";
import { buildDataset } from "../build";
import { readDatasetHeader, serializeDataset, writeDatasetFile } from "../file";

const FIXTURE = join(__dirname, "../../data/__tests__/fixtures/data");
const MONDAY = new Date("2026-12-28T00:00:00.000Z");
const TUESDAY = new Date("2026-12-29T00:00:00.000Z");

const folders: string[] = [];
afterEach(() => {
  for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true });
});
const folder = () => {
  const path = mkdtempSync(join(tmpdir(), "dataset-"));
  folders.push(path);
  return path;
};

describe("the built dataset", () => {
  it("is the same bytes for the same data and build time, and its version ignores the time", () => {
    const first = buildDataset(loadSourceData(FIXTURE), MONDAY);
    expect(serializeDataset(buildDataset(loadSourceData(FIXTURE), MONDAY))).toBe(
      serializeDataset(first),
    );
    expect(buildDataset(loadSourceData(FIXTURE), TUESDAY).version).toBe(first.version);
  });

  it("has another version when any value of the data changes", () => {
    const data = loadSourceData(FIXTURE);
    const before = buildDataset(data, MONDAY).version;
    const shiba = data.breeds.find((breed) => breed.slug === "shiba-inu");
    if (!shiba?.translations.ja) throw new Error("The fixture has no Japanese shiba-inu");
    shiba.translations.ja.name = "柴";
    expect(buildDataset(data, MONDAY).version).not.toBe(before);
  });
});

describe("writeDatasetFile", () => {
  it("writes a missing file, then leaves it and its build time alone while the data is the same", () => {
    const file = join(folder(), "generated", "dataset.txt");
    const written = writeDatasetFile(FIXTURE, file, MONDAY);
    expect(written).toMatchObject({ written: true, builtAt: MONDAY.toISOString() });
    const bytes = readFileSync(file, "utf8");
    expect(writeDatasetFile(FIXTURE, file, TUESDAY)).toEqual({ ...written, written: false });
    expect(readFileSync(file, "utf8")).toBe(bytes);
  });

  it("rewrites a file built from other data, or cut short", () => {
    const data = folder();
    cpSync(FIXTURE, data, { recursive: true });
    const file = join(folder(), "dataset.txt");
    const old = writeDatasetFile(data, file, MONDAY);
    const breed = join(data, "breeds/akita/en.yaml");
    writeFileSync(breed, readFileSync(breed, "utf8").replace("name: Akita", "name: Akita Inu"));
    const current = writeDatasetFile(data, file, TUESDAY);
    expect(current.written).toBe(true);
    expect(current.version).not.toBe(old.version);
    expect(readDatasetHeader(file)).toEqual({
      version: current.version,
      builtAt: TUESDAY.toISOString(),
    });

    writeFileSync(file, readFileSync(file, "utf8").slice(0, 100));
    expect(writeDatasetFile(data, file, MONDAY).written).toBe(true);
  });

  it("fails with the data's problems instead of keeping the file it built before", () => {
    const data = folder();
    cpSync(FIXTURE, data, { recursive: true });
    const file = join(folder(), "dataset.txt");
    writeDatasetFile(data, file, MONDAY);
    const breed = join(data, "breeds/akita/breed.yaml");
    writeFileSync(breed, readFileSync(breed, "utf8").replace("size: large", "size: huge"));
    expect(() => writeDatasetFile(data, file, TUESDAY)).toThrow(DataProblemsError);
  });
});
