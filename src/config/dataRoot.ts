import { existsSync } from "node:fs";
import { dirname, join } from "node:path";

/**
 * The repository's `data/`, found from this file rather than the working directory, so the server
 * starts from any directory: as `src/config/` under tsx, and as `dist/src/config/` once built.
 */
export const findDataRoot = (from: string = __dirname): string => {
  for (let folder = from; ; folder = dirname(folder)) {
    if (existsSync(join(folder, "package.json")) && existsSync(join(folder, "data")))
      return join(folder, "data");
    if (dirname(folder) === folder) throw new Error(`No data/ beside a package.json above ${from}`);
  }
};
