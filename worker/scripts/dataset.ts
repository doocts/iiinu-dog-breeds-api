/** The dataset file the Worker bundles (worker/src/dataset.ts), and how it is kept current. */
import * as path from "path";
import { writeDatasetFile } from "../../shared/dataset/file";

const REPO_ROOT = path.join(__dirname, "..", "..");

export const DATASET_FILE = path.join(REPO_ROOT, "worker", "generated", "dataset.txt");

/**
 * Builds the dataset of `data/` into DATASET_FILE, or leaves the file as it is when it already
 * holds that version. Every script that bundles the Worker (worker:dev, the Worker tests and
 * worker:deploy) runs this first, so none bundles data older than `data/`.
 */
export const buildWorkerDataset = () =>
  writeDatasetFile(path.join(REPO_ROOT, "data"), DATASET_FILE);
