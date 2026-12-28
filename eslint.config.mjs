import globals from "globals";
import base from "./.standards/eslint.base.js";

const config = [
  {
    ignores: [
      "**/node_modules/**",
      "dist/**",
      "coverage/**",
      "worker/.wrangler/**",
      "worker/worker-configuration.d.ts",
      "prisma/seeds/breeds_draft/**",
      ".standards/**",
      ".claude/**",
    ],
  },
  ...(await base({ react: false })),
  {
    languageOptions: { globals: globals.node },
    rules: {
      "@typescript-eslint/no-explicit-any": "warn",
    },
  },
];

export default config;
