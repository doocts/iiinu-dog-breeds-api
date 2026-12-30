import type { Dataset } from "../../shared/dataset/rows";
// `pnpm data:build` writes this file from data/ (worker/scripts/build-dataset.ts). A .txt file is
// a Text module under Wrangler's default rules: the bundle holds the JSON as one string, and
// nothing parses it while the isolate starts, where a JSON module would be evaluated whole.
import datasetText from "../generated/dataset.txt";

/**
 * The bundled dataset, parsed afresh on each call: the app calls it once per isolate. The text
 * stays in memory as long as the isolate does; a module's source cannot be released.
 */
export const readBundledDataset = (): Dataset => JSON.parse(datasetText) as Dataset;
