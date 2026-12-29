# Database

Local development uses SQLite through Prisma. Production uses Cloudflare D1 and loads the same data from SQL that `pnpm worker:generate` writes. The schema is in `prisma/schema.prisma`.

## Commands

| Command | What it does |
|---|---|
| `pnpm prisma:generate` | Generate the Prisma client. Run it after you install and after every schema change. |
| `pnpm prisma:push` | Apply `schema.prisma` to `prisma/dev.db` |
| `pnpm prisma:seed` | Load the seed data into `prisma/dev.db` |
| `pnpm prisma:reset` | Delete `prisma/dev.db`, then push the schema and seed again |

## Reset the database

```bash
pnpm prisma:reset
```

The command runs these steps:

1. Delete `prisma/dev.db`.
2. Run `prisma db push` to create the tables.
3. Run `tsx prisma/seeds/seed.ts` to load the seed data.

## Change the schema

After you edit `prisma/schema.prisma`, generate both Prisma clients and apply the schema:

```bash
pnpm prisma:generate
pnpm --dir worker prisma:generate
pnpm prisma:push
```

`prisma:push` doesn't generate the client. If a change drops data, such as a removed column, Prisma stops and warns you. To apply it anyway, run `pnpm exec prisma db push --accept-data-loss`.

## Seed data

`data/` holds the data as YAML: breeds, attribute values, diseases and kennel clubs, one file per language beside the files of values that do not depend on the language, and each breed's images. `shared/data/load.ts` reads the whole tree into memory (`loadSeedData`) and checks it against the definitions in `shared/data/schema.ts`; it does not touch the database. `pnpm lint:data` runs the check and `pnpm data:schemas` writes the JSON Schemas editors use. The files and their rules are described in [data/README.md](../data/README.md).

`pnpm prisma:seed` (`prisma/seeds/seed.ts`) loads the tree, turns it into the rows of every table with `buildRows` (`prisma/seeds/rows.ts`, which does not touch the database either) and replaces every table's rows with them in one transaction, one `createMany` per table, parents first. It leaves `_meta` alone. `buildRows` takes the values as the data writes them: what the data leaves out is NULL, a language without its own file gets a copy of the English row with `isFallback` set, and each language's `sortOrder` and `indexHeading` are computed by that language's rules (`prisma/seeds/collation.ts`).

## The `_meta` table

`_meta` records which data release D1 holds (`dataVersion`), and `meta { dataVersion }` reads it. The release scripts own it: `worker/migrations/0000_meta.sql` creates it and the sync writes the version (see [worker/README.md](../worker/README.md#release-order)). Prisma models it as `Meta` so the API can read it, and `worker/scripts/generate-init-sql.ts` leaves it out of `0001_init.sql`, so resetting the schema keeps the recorded version. A local database made with `prisma:push` has the table but no version, so `meta` returns an error there.
