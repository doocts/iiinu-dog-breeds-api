import { serve } from "@hono/node-server";
import { loadSourceData } from "../shared/data/load";
import { buildDataset } from "../shared/dataset/build";
import type { Dataset } from "../shared/dataset/rows";
import { createApp } from "./app";
import { findDataRoot } from "./config/dataRoot";
import { env } from "./config/env";

// The repository's `data/` is read and checked once, when the server starts, so a
// problem in it stops the start with every problem listed instead of failing the first request.
// `meta.releasedAt` is this time.
const dataRoot = findDataRoot();
const builtAt = new Date();
let startupDataset: Dataset | undefined = buildDataset(loadSourceData(dataRoot), builtAt);

// Handed over once, so the process does not hold the rows the snapshot leaves out. A retry after
// a failed snapshot build reads data/ again, with the same build time.
const app = createApp(() => {
  const dataset = startupDataset ?? buildDataset(loadSourceData(dataRoot), builtAt);
  startupDataset = undefined;
  return dataset;
});

serve({ fetch: app.fetch, port: env.PORT }, () => {
  console.log(`Application is running on: http://localhost:${env.PORT}`);
});

const shutdown = () => process.exit(0);

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
