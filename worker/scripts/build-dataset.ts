/**
 * pnpm data:build: writes the dataset of data/ to worker/generated/dataset.txt, the file the
 * Worker bundles. worker:dev, the Worker tests and worker:deploy run it themselves.
 */
import { DataProblemsError } from "../../shared/data/load";
import { buildWorkerDataset, DATASET_FILE } from "./dataset";

try {
  const { version, builtAt, written } = buildWorkerDataset();
  console.log(
    written
      ? `data:build: wrote ${DATASET_FILE} (version ${version}).`
      : `data:build: ${DATASET_FILE} already holds version ${version} (built ${builtAt}).`,
  );
} catch (error) {
  console.error(error instanceof DataProblemsError ? error.message : error);
  process.exit(1);
}
