/**
 * The edge cache's version (CACHE_VERSION) for worker:deploy and worker:dev. It reads files but
 * never runs wrangler, so it can be unit-tested.
 */
import { createHash } from "crypto";
import * as fs from "fs";
import * as path from "path";

const REPO_ROOT = path.join(__dirname, "..", "..");

/** Source trees whose code decides what a response looks like (schema, resolvers, HTTP layer). */
const CODE_DIRS = ["shared", "worker/src"];

type CacheVersionInputs = { dataVersion: string; code: string };

/**
 * Response-cache version: the first 16 hex characters of sha256(data version + response code).
 * Every release that changes the data, the schema, the resolvers or the HTTP layer orphans the
 * edge cache without editing wrangler.toml.
 */
export const computeCacheVersion = ({ dataVersion, code }: CacheVersionInputs): string =>
  createHash("sha256").update(`${dataVersion}\n${code}`).digest("hex").slice(0, 16);

/** Repository-relative .ts files under CODE_DIRS, excluding tests, in a stable order. */
export const listCodeInputs = (): string[] => {
  const files: string[] = [];
  const walk = (rel: string) => {
    for (const entry of fs.readdirSync(path.join(REPO_ROOT, rel), {
      withFileTypes: true,
    })) {
      const child = `${rel}/${entry.name}`;
      if (entry.isDirectory()) {
        if (entry.name !== "__tests__" && entry.name !== "node_modules") walk(child);
      } else if (/\.ts$/.test(entry.name) && !/\.(test|spec)\.ts$/.test(entry.name)) {
        files.push(child);
      }
    }
  };
  CODE_DIRS.forEach(walk);
  return files.sort();
};

/** computeCacheVersion for the dataset of `dataVersion` and the code in the working tree. */
export const readCacheVersion = (dataVersion: string): string =>
  computeCacheVersion({
    dataVersion,
    code: listCodeInputs()
      .map((file) => `${file}\n${fs.readFileSync(path.join(REPO_ROOT, file), "utf-8")}`)
      .join("\n"),
  });
