import { spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

it("fails instead of writing nothing when the data folder does not exist", () => {
  root = join(tmpdir(), "no-such-data-folder");
  const result = spawnSync(process.execPath, ["--import", "tsx", SCRIPT, root], {
    encoding: "utf8",
  });

  expect(result.status).toBe(1);
  expect(existsSync(root)).toBe(false);
});
