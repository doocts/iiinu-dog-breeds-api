# Database

Local development uses SQLite through Prisma. Production uses Cloudflare D1 and loads the same data from SQL that `pnpm worker:generate` writes. The Worker reads D1 through its binding, not through Prisma. The schema is in `prisma/schema.prisma`.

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

`pnpm prisma:seed` (`prisma/seeds/seed.ts`) loads the tree, turns it into the rows of every table with `buildRows` (`prisma/seeds/rows.ts`, which does not touch the database either) and replaces every table's rows with them in one transaction, one `createMany` per table, parents first. It leaves `_meta` alone. `buildRows` takes the values as the data writes them: what the data leaves out is NULL, a language without its own file gets a copy of the English row with `isFallback` set, and each language's `sortOrder` and `indexHeading` are computed by that language's rules (`shared/collation.ts`, which the breed list also compares cursors with). `sortOrder` goes by heading first, in the order an index lists them (in Japanese the gojūon rows, then A to Z, then #), and within a heading by the reading or name with accents, case, voicing marks and small kana folded as the heading folds them and spaces, punctuation and symbols (middle dots, hyphens, apostrophes, full stops, brackets, equals signs …) dropped, then as written. In Japanese this is dictionary order: the long vowel mark ー reads as the vowel of the kana before it (アー as アア, コー as コオ, シェー as シエエ), so アーフェンピンシャー comes before アイスランド; after ン, or with no kana before it, ー stays as written and sorts after every kana. Where the folded keys are equal, the written form decides (アア before アー). So walking a list by `sortOrder` never returns to a heading, and in a language with its own script, rows whose text is in Latin letters (such as English fallback rows) come after the rows in that script.

## Tables

Every key is a slug, or the slugs of the rows a row belongs to; there are no numeric ids, so a key stays the same from one release to the next. Every reference is a foreign key. Each translation table has one row per row and language (`Locale.code`): a language without its own text holds a copy of the English row with `isFallback` set. Read one language's rows; do not mix languages.

| Table | Key | What it holds |
|---|---|---|
| `Locale` | `code` | The languages, from `shared/registry/locales.ts`, in `position` order: the BCP 47 `tag`, the `endonym` (the language's name in itself) and the words of image alt texts (`imageAltTemplate` with `{name}` and `{view}`, the views `imageViewSide` and `imageViewFront`), from `data/locales/<tag>.yaml`. |
| `Breed` | `slug` | Values that do not depend on the language: `heightMin`/`heightMax` (cm), `weightMin`/`weightMax` (kg), `lifeExpectancy` (years) and `updatedAt`. An unknown value or range end is NULL. |
| `BreedTranslation` | `breedSlug`, `locale` | The name, `reading` (Japanese kana; NULL where the language has none), the texts, `isHumanReviewed` and `updatedAt` of that language, with `sortOrder` (from 1, the language's order) and `indexHeading` (such as カ or K). A fallback row carries the English review flag and date, since it shows the English text. |
| `BreedAlternativeName` | `breedSlug`, `locale`, `name` | Other names, in `position` order. Only languages that list them have rows: names are never copied from English. |
| `BreedFormerSlug` | `formerSlug` | Slugs a breed had before, so that old links find it. A former slug is never a live breed slug (the data check enforces it). |
| `BreedImage` | `breedSlug`, `view` | The pictures in `data/breeds/<slug>/images/`: `view` is `side` or `front`, `path` is `breeds/<slug>/<view>.png` on the image host (`IMAGE_BASE_URL` in `shared/schema/images.ts`, which builds the URL the API returns), with `width`, `height` and `contentType`. |
| `AttributeKind` | `kind` | The attribute kinds (`sizes`, `colors` …), from `shared/registry/attributes.ts`. |
| `BreedField` | `field` | The breed fields that hold attributes (`size`, `kennelClubSize`, `colors` …), the `kind` each points at, its `cardinality` (`one` or `many`) and `listsBreeds`: whether the kind's values list their breeds by this field (`size` does, `kennelClubSize` does not; one field per kind). |
| `Attribute` | `kind`, `slug` | Every attribute value in `position` order, `parentSlug` for the kinds that form a tree (roles, countries; the parent is of the same kind), `hexCodes` (a JSON array of `#rrggbb`, colors and eye colors), `isoCode` and `countryKind` (countries). A column a kind does not have is NULL. `unknown` is a value ("looked into, not known"), unlike a missing link ("not recorded"). |
| `AttributeTranslation` | `kind`, `slug`, `locale` | Name and description. Kinds without readings (sizes, statuses …) have NULL `reading` and `indexHeading` and sort by `position`; the others sort by reading, or by name in languages without readings. |
| `BreedAttribute` | `breedSlug`, `field`, `slug` | A breed's value of a field, in `position` order (the order of the data file). `kind` and `cardinality` repeat the field's, so that the foreign key to `BreedField` stops a link to another kind, and a partial unique index on (`breedSlug`, `field`) `WHERE cardinality = 'one'` stops a second value in a single-valued field. |
| `Disease`, `DiseaseTranslation` | `slug`; `diseaseSlug`, `locale` | Diseases in `position` order, and their names, readings, order, headings, descriptions and source (`sourceUrl`, `sourceTitle`, `sourcePublisher`). A source belongs to the language that cites it: a fallback row, or a language that cites none, has NULL there. |
| `BreedDisease` | `breedSlug`, `diseaseSlug` | A breed's diseases, in `position` order. |
| `KennelClub`, `KennelClubTranslation` | `slug`; `kennelClubSlug`, `locale` | The clubs in `position` order, with `abbreviation`, `countrySlug` (a country attribute; `countryAttributeKind` is always `countries`, so the foreign key can name the kind) and `websiteUrl`, and each club's name. |
| `KennelClubGroup`, `KennelClubGroupTranslation` | `kennelClubSlug`, `slug`; plus `locale` | A club's groups, sections and classes in `position` order, with `parentSlug` in the same club, and their names and descriptions. |
| `BreedRecognition` | `breedSlug`, `kennelClubSlug` | A breed's place in a club: `groupSlug` (NULL when the club files it in no group), `status` (`recognized`, `provisional`, `foundation-stock`, `miscellaneous`), and `standardNumber`. One per club; the data lists them in the order of the clubs. |

The database checks keys, references, the kind of every link and single-valued fields. What SQL cannot check here, such as a `parent` on a kind that is not a tree, a loop of parents, `hexCodes` on a kind without them or a former slug that is a live slug, the data check (`pnpm lint:data`) stops before the seed runs.

## D1 SQL files

`pnpm worker:generate` writes `worker/migrations/0001_init.sql` from the schema and `0002_seed.sql` from `prisma/dev.db`. D1 loads each file in one transaction with foreign keys enforced: deferring them postpones the checks but not `ON DELETE CASCADE`. So the init file drops tables children first and the seed file inserts tables parents first, both ordered from the foreign keys, and each runs again on a database that already holds data. `worker/scripts/__tests__/initSql.test.ts` loads the real files that way. The Worker tests build their D1 from `0000_meta.sql` and `0001_init.sql` plus the rows `buildRows` makes from the fixture tree in `shared/data/__tests__/fixtures/` (`worker/test/global-setup.ts`), not the 13 MB seed.

## The `_meta` table

`_meta` records which data release D1 holds (`dataVersion`) and when it was released (`releasedAt`, an ISO 8601 date and time), and `meta { dataVersion releasedAt }` reads them. The release scripts own it: `worker/migrations/0000_meta.sql` creates it and the sync writes both keys (see [worker/README.md](../worker/README.md#release-order)). Prisma models it as `Meta` so that `prisma db push` creates it locally, and `worker/scripts/generate-init-sql.ts` leaves it out of `0001_init.sql`, so resetting the schema keeps the recorded version. A local database made with `prisma:push` has the table but no rows, so `meta` returns null for both there. `_meta` is read in the same batch as every other table when an isolate loads its snapshot of the data (see [the query budget](../CONTRIBUTING.md#query-budget)), so `dataVersion` always names the release the answers come from.
