import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, describe, expect, it } from "vitest";

const SCRIPT = join(__dirname, "..", "lint-data.ts");
const FIXTURE = join(__dirname, "..", "..", "shared", "data", "__tests__", "fixtures", "data");

const copies: string[] = [];
afterEach(() => {
  for (const copy of copies.splice(0)) rmSync(copy, { recursive: true, force: true });
});

const lintData = (root: string) =>
  spawnSync(process.execPath, ["--import", "tsx", SCRIPT, root], { encoding: "utf8" });

describe("pnpm lint:data", () => {
  it("exits 1 and prints each problem as file:line:column when the data has problems", () => {
    const root = mkdtempSync(join(tmpdir(), "lint-data-"));
    copies.push(root);
    cpSync(FIXTURE, root, { recursive: true });
    const file = join(root, "breeds", "shiba-inu", "breed.yaml");
    writeFileSync(file, readFileSync(file, "utf8").replace("- black", "- creme"));

    const result = lintData(root);

    expect(result.status).toBe(1);
    expect(result.stdout.split("\n")).toContainEqual(
      expect.stringMatching(new RegExp(`^${file}:\\d+:\\d+ .*'creme'`)),
    );
  });

  it("exits non-zero when the folder it is given does not exist", () => {
    expect(lintData(join(tmpdir(), "no-such-data-folder")).status).not.toBe(0);
  });

  it("exits non-zero when run without a folder where there is no data folder", () => {
    const empty = mkdtempSync(join(tmpdir(), "lint-data-empty-"));
    copies.push(empty);
    const tsx = pathToFileURL(require.resolve("tsx")).href;

    const result = spawnSync(process.execPath, ["--import", tsx, SCRIPT], {
      cwd: empty,
      encoding: "utf8",
    });

    expect(result.status).toBe(1);
  });

  it("exits 0 when the data has no problems", () => {
    expect(lintData(FIXTURE).status).toBe(0);
  });
});
