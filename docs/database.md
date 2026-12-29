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

`prisma/seeds/seed.ts` loads the tables in this order, so each row can refer to rows loaded before it:

1. Attribute tables: colors, patterns, sizes, statuses, breed types, roles, countries, kennel clubs, coats, ears, eyes, heads, legs, tails and bodies
2. Kennel club groups: AKC, ANKC, CKC, FCI, NZKC, KC, UKC and JKC
3. Diseases
4. Breeds, with their aliases and their links to colors, ears, eyes, patterns, tails and diseases
5. Breed media, one row for each image file in `data/breeds/<slug>/images/`
6. Translations, built from the rows above (see [Translations](#translations))

Each breed is a folder, `prisma/seeds/breeds/<slug>/index.ts`, whose default export holds the breed's data:

```typescript
// prisma/seeds/breeds/shiba-inu/index.ts
export default {
  nameEn: "Shiba Inu",
  nameJa: "柴犬",
  slug: "shiba-inu",
  // ...
};
```

The loader skips folders whose names start with `_`, such as `_example`. These files are frozen while the API moves to the YAML data below; to add or correct a breed, edit `data/` (see [data/README.md](../data/README.md)).

## YAML data

`data/` holds the same data as YAML: breeds, attribute values, diseases and kennel clubs, one file per language beside the files of values that do not depend on the language, and each breed's images. It is not read by the seed above yet: the current database, and the D1 SQL that `pnpm worker:generate` writes, still come from the TypeScript seed files. The YAML becomes the source of the new database in a later release, and the TypeScript seed files are removed then.

`shared/data/load.ts` reads the whole tree into memory (`loadSeedData`) and checks it against the definitions in `shared/data/schema.ts`; it does not touch the database. `pnpm lint:data` runs the check and `pnpm data:schemas` writes the JSON Schemas editors use. The files and their rules are described in [data/README.md](../data/README.md).

## Data model

```
Breed
 ├── Size, Country, Role, Coat, Body, Head, Leg, Status, BreedType   (many-to-one)
 ├── one group in each kennel club: AKC, ANKC, CKC, FCI, NZKC, KC, UKC, JKC   (many-to-one)
 ├── Color[], Ear[], Eye[], Pattern[], Tail[], Disease[]   (many-to-many)
 ├── BreedAlias[]   (one-to-many)
 └── BreedMedia[]   (one-to-many, type IMAGE or VIDEO)

KennelClub   (one row per club, with its Country; no relation to Breed)

BreedTranslation        one row per breed and language
BreedAliasTranslation   one row per alias and language
DiseaseTranslation      one row per disease and language
Translation             one row per master or kennel club row and language, keyed by model and slug
```

## Translations

The four translation tables hold each language's text in rows rather than in columns, so a language can be added as data. The GraphQL fields that follow the `locale` argument (`name`, `description`, a breed's texts, `reading`, `sortOrder`, `indexHeading`, `translations`, a disease's source, an alias's `name`, an image's `alt`) read them. The deprecated per-language fields (`nameEn`, `nameJa`, `kana` and the others) still read the `xxxEn` / `xxxJa` columns, which the seed files keep filling.

The resolvers never select a translation through a Prisma relation. Prisma loads a relation with the parent keys in an `IN` list, and D1 binds at most 100 values per query, so a list of a thousand breeds would take a dozen queries. They read the rows of one language, alone or with a short list of keys, and join them in memory (`shared/schema/resolvers/helpers/translation.ts`). `Translation` and `DiseaseTranslation` are read whole per language, which the Worker keeps in memory with the other reference tables.

The seed builds the tables last (`prisma/seeds/translation.ts`) from those columns, for every language in `shared/types/locales.ts`:

- Every breed, disease, master row and kennel club has a row in every language. A value the language lacks is filled with the English one. A disease's source (URL, title and site name) is filled from English only when the language has none of the three.
- An alias has a row in a language when it has a name in that language or in English.
- `reading` is the Japanese `kana`; other languages have none yet.
- `sortOrder` numbers the rows of one language and one table from 1. Japanese sorts by `kana` where the table has it and by the name otherwise, English by the name, both in code point order with missing values first, which is the order `breeds` returns. Other languages use their collation.
- `indexHeading` is the heading an index lists the row under: the gojūon row in Japanese (ア, カ, サ …), the first letter A to Z in English, or `#`.

`Translation` has no foreign key, since one table serves many models. The seed stops when a row in any table lacks a language, or when a `Translation` row has no row to translate. A new master needs nothing more: its rows are translated through its entry in `shared/types/masters.ts`.
