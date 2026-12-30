# script/

Run these scripts from the repository root.

| Script | Command | What it does |
|---|---|---|
| [lint-data.ts](./lint-data.ts) | `pnpm lint:data` | Checks the YAML data in `data/` and prints each problem with its file, line and column |
| [generate-data-schemas.ts](./generate-data-schemas.ts) | `pnpm data:schemas` | Writes the JSON Schemas editors use for the data files to `data/schemas/` |

To add or correct a breed, see the [data guide](../data/README.md).
