/**
 * pnpm lint:data [root]: checks the seed data (default `data/`) and prints each problem as
 * `file:line:column message`. Exits 1 when there is any, including a root that does not exist.
 */
import { join } from "node:path";
import { DataProblemsError, formatDataProblem, loadSeedData } from "../shared/data/load";

const root = process.argv[2] ?? "data";

try {
  const data = loadSeedData(root);
  console.log(`lint:data: ${data.breeds.length} breeds in ${root}/, no problems.`);
} catch (error) {
  if (!(error instanceof DataProblemsError)) throw error;
  for (const problem of error.problems) {
    console.log(formatDataProblem({ ...problem, file: join(root, problem.file) }));
  }
  console.log(`lint:data: ${error.problems.length} problem(s) in ${root}/.`);
  process.exitCode = 1;
}
