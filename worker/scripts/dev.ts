/**
 * pnpm worker:dev [wrangler dev options]: builds the dataset of data/ and runs the Worker
 * locally with CACHE_VERSION set as a deploy sets it, so a restart after a data or code change
 * does not answer from the local cache of the old data.
 */
import { spawnSync } from "child_process";
import * as path from "path";
import { buildWorkerDataset } from "./dataset";
import { readCacheVersion } from "./releaseVersion";

const dataset = buildWorkerDataset();
const { status } = spawnSync(
  "pnpm",
  [
    "exec",
    "wrangler",
    "dev",
    "--var",
    `CACHE_VERSION:${readCacheVersion(dataset.version)}`,
    ...process.argv.slice(2),
  ],
  { cwd: path.join(__dirname, ".."), stdio: "inherit" },
);
process.exit(status ?? 1);
