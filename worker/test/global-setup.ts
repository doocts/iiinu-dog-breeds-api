/**
 * Runs in Node before the workerd tests: builds the dataset of data/ into the file the Worker
 * bundles, as worker:dev and worker:deploy do, and hands its version to the tests.
 */
import type { TestProject } from "vitest/node";
import { buildWorkerDataset } from "../scripts/dataset";

export default function setup(project: TestProject) {
  const { version, builtAt } = buildWorkerDataset();
  project.provide("dataset", { version, builtAt });
}

declare module "vitest" {
  export interface ProvidedContext {
    dataset: { version: string; builtAt: string };
  }
}
