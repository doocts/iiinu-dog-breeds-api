import { join } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    // One copy of graphql, as in production: Vite would give the code under test graphql's ESM
    // build, while the libraries it loads from node_modules (graphql-yoga, @graphql-tools) get
    // its CommonJS build, and Yoga does not recognise an error made by the other copy.
    alias: [{ find: /^graphql$/, replacement: join(__dirname, "node_modules/graphql/index.js") }],
  },
  test: {
    environment: "node",
    include: [
      "src/**/*.test.ts",
      "shared/**/*.test.ts",
      "worker/src/**/*.test.ts",
      "prisma/**/*.test.ts",
      "worker/scripts/**/*.test.ts",
      "script/**/*.test.ts",
    ],
  },
});
