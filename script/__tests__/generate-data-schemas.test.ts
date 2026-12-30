import { spawnSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";

const SCRIPT = join(__dirname, "..", "generate-data-schemas.ts");
const FIXTURE = join(__dirname, "..", "..", "shared", "data", "__tests__", "fixtures", "data");

let root = "";
afterEach(() => rmSync(root, { recursive: true, force: true }));

it("replaces stale schema files and leaves other files in the schemas folder alone", () => {
  root = mkdtempSync(join(tmpdir(), "data-schemas-"));
  cpSync(FIXTURE, root, { recursive: true });
  const schemas = join(root, "schemas");
  mkdirSync(join(schemas, "notes"), { recursive: true });
  writeFileSync(join(schemas, "README.md"), "");
  writeFileSync(join(schemas, "removed-kind.schema.json"), "{}");

  const result = spawnSync(process.execPath, ["--import", "tsx", SCRIPT, root], {
    encoding: "utf8",
  });

  expect(result.status).toBe(0);
  expect(existsSync(join(schemas, "breed.schema.json"))).toBe(true);
  expect(existsSync(join(schemas, "removed-kind.schema.json"))).toBe(false);
  expect(existsSync(join(schemas, "README.md"))).toBe(true);
  expect(existsSync(join(schemas, "notes"))).toBe(true);
});

it("lets an editor leave out a breed's lists, which read as empty", () => {
  root = mkdtempSync(join(tmpdir(), "data-schemas-"));
  cpSync(FIXTURE, root, { recursive: true });
  const result = spawnSync(process.execPath, ["--import", "tsx", SCRIPT, root], {
    encoding: "utf8",
  });
  expect(result.status).toBe(0);
  const breed = JSON.parse(readFileSync(join(root, "schemas", "breed.schema.json"), "utf8")) as {
    required: string[];
  };
  expect(breed.required).toContain("slug");
  for (const list of ["colors", "roles", "diseases", "recognitions", "formerSlugs"])
    expect(breed.required).not.toContain(list);
});

it("fails instead of writing nothing when the data folder does not exist", () => {
  root = join(tmpdir(), "no-such-data-folder");
  const result = spawnSync(process.execPath, ["--import", "tsx", SCRIPT, root], {
    encoding: "utf8",
  });

  expect(result.status).toBe(1);
  expect(existsSync(root)).toBe(false);
});
