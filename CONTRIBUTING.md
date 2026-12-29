# Contributing to Iiinu Dog Breeds API

This page covers the local setup, the pull request workflow and the code standards.

---

## Getting started

```bash
git clone https://github.com/doocts/iiinu-dog-breeds-api.git
cd iiinu-dog-breeds-api
pnpm install
cp .env.example .env
pnpm prisma:generate
pnpm prisma:push
pnpm prisma:seed
pnpm start:dev
```

See [docs/getting-started.md](./docs/getting-started.md) for the full local setup guide.

---

## Workflow

1. Fork the repository and create a branch from `main`:
   ```bash
   git checkout -b feat/my-feature
   ```
2. Make your change. Add a test when it catches a realistic bug (see Tests below).
3. Run the same checks as CI before you push:
   ```bash
   pnpm lint
   pnpm typecheck
   pnpm build
   pnpm test
   pnpm test:worker
   ```
4. Open a pull request against `main`. Fill in the template and link the related issues.

---

## Code standards

- **Language**: Write code, comments and commit messages in English.
- **Naming**: Use `camelCase` for variables and functions, `PascalCase` for types, `UPPER_SNAKE_CASE` for constants and `kebab-case` for slugs and file names.
- **Style**: Biome formats the code (`pnpm format`). ESLint and `biome check` lint it (`pnpm lint`). Run `pnpm format` before you commit.
- **Comments**: Write a comment only to explain why the code doesn't take the obvious approach. Don't restate what the code does.
- **Tests**: Write a test when you can name the realistic bug it catches. Test behavior through public entry points, such as a GraphQL request through `app.request()` or an exported helper. You don't need a running server.
- **Two runtimes**: `src/` (Node.js) and `worker/` (Cloudflare Workers) share the GraphQL schema, the resolvers and the server settings in `shared/`. Change them once, in `shared/`. Only code for one runtime goes in `src/` or `worker/src/`: the database client, the response cache and start-up.
- **Schema changes**: After you edit `prisma/schema.prisma`, run `pnpm prisma:generate` at the root and `pnpm --dir worker prisma:generate`, then `pnpm prisma:reset` and `pnpm worker:generate`, and commit the SQL in `worker/migrations/` with the change. CI fails when that SQL is out of date.
- **Registry**: The languages (`shared/registry/locales.ts`), the attribute kinds and the breed fields (`shared/registry/attributes.ts`) are each listed once. The GraphQL `Locale` enum and the data checks come from them.
- **Images**: The image host is one constant, `IMAGE_BASE_URL` in `shared/schema/images.ts`. The tables hold each picture's path on the host, so moving the pictures changes that constant, not the data.

---

## Query budget

The API answers from a database that charges per statement and per row read, so every resolver keeps to these rules. The tests in `shared/schema/__tests__/queryCount.test.ts` count the statements of each kind of request and fail when a change breaks them.

- **A fixed number of statements.** A request sends the same number of statements whether it asks for one breed or 2,000, one value or every value. A resolver never reads the database once per row: it reads whole tables, or one language's rows, once per request, and joins them in memory. The breeds of a page are read together, one statement per table, through the loader in `shared/schema/breedRows.ts`.
- **At most 100 bound values per statement.** D1 rejects more. A list of slugs goes in as one JSON value and is read with `json_each`, never as one placeholder per slug.
- **No statement per breed.** Not in a field resolver, not in a connection, not in a filter. A filter is one SQL statement over the whole table (`shared/schema/breedListSql.ts`).
- **Cached values are immutable.** On the Worker, tables read once are kept for the life of the isolate and shared by every request (`shared/schema/valueCache.ts`). They are frozen when stored: build a new value from a cached one, never change it in place.

The cost limit in `shared/http/operationLimits.ts` keeps a single document within these bounds. If you add a field that returns a list, check that the largest documents in `shared/http/__tests__/clientDocuments.ts` still pass well under the limit.

---

## Where behaviour is tested

| What | Where |
|---|---|
| The GraphQL contract: every field, argument and description | `shared/schema/__tests__/schema.test.ts` and its snapshot `__snapshots__/schema.graphql`. Update the snapshot on purpose (`pnpm test -u`) and read the diff. |
| What each part of the schema answers | `shared/schema/__tests__/` (`attributes`, `breed`, `breedList`, `diseases`, `kennelClubs`, `foundation`), against a database seeded from the fixture in `shared/data/__tests__/fixtures/` |
| How many statements a request sends | `shared/schema/__tests__/queryCount.test.ts` |
| The order of names in each language | `shared/__tests__/collation.test.ts` |
| The query limits, and that every graphql example in the docs runs | `shared/http/__tests__/operationLimits.test.ts` |
| The HTTP layer: caching, CORS, errors | `shared/http/__tests__/http.test.ts`, and the wiring in `src/__tests__/app.test.ts` |
| Reading and checking `data/` | `shared/data/__tests__/` |
| The Worker with a local D1 | `worker/test/` (`pnpm test:worker`), for what only D1 can show |
| The generated SQL and the release script | `worker/scripts/__tests__/` |

Test behaviour that lives in `shared/` once, there. A runtime's own tests check only its wiring.

---

## Breed data

To add or correct a breed, edit the YAML files in `data/`, following the [data guide](./data/README.md). `pnpm lint:data` checks them, and `pnpm lint` runs it too. After a change to `data/`, run `pnpm prisma:reset` to load it locally and `pnpm worker:generate` to rewrite `worker/migrations/`, and commit that SQL with the change.

### Add an attribute kind

1. Add an entry to `ATTRIBUTE_KINDS` in `shared/registry/attributes.ts`: the folder name, the GraphQL type name, a description, and whether names carry a reading and values form a tree.
2. Add the breed fields that point at it to `BREED_FIELDS` in the same file, each with its cardinality (`one` or `many`) and a description.
3. Add the folder `data/attributes/<kind>/` with `values.yaml`, `en.yaml` and the other languages' files, and set the field in the breeds' `breed.yaml`.
4. Run `pnpm data:schemas`, then the tests. The GraphQL type, its list and lookup, the `Breed` field, the `BreedFilter` key, the tables' rows and the data checks all come from the registry; the schema snapshot shows what changed.

The database needs no change: one table holds every kind.

### Add a language

1. Add an entry to `LOCALES` in `shared/registry/locales.ts`: its code, BCP 47 tag, the `Locale` enum value, and whether names carry a reading.
2. Add `data/locales/<tag>.yaml` with the language's name in itself and the words of the image alt text.
3. Add `<tag>.yaml` files beside the English ones. A language file is complete or absent; where it is absent, the API returns the English text and says so with `isFallback`.
4. Run `pnpm data:schemas` and the tests, and update the schema snapshot for the new `Locale` value.

The database needs no change: texts are rows per language. A language without a reading sorts with `Intl.Collator` (`shared/collation.ts`).

### Add a kennel club

1. Add the club's slug to `data/kennel-clubs/values.yaml`, at the place it should have in the list.
2. Add `data/kennel-clubs/<club>/` with `club.yaml` (slug, abbreviation, and optionally country and website), `groups.yaml` (its groups in order, with `parent` for sections and classes), and `en.yaml` and the other languages' names.
3. Add the club's recognitions to the breeds' `breed.yaml`.

No code changes: clubs and their groups are data.

The API is being rebuilt on a database built from `data/` (see the [README](./README.md#this-branch-is-being-rebuilt)). A correction made in `data/` reaches the API when the rebuilt API is released.

---

## Code of conduct

This project follows the [Contributor Covenant Code of Conduct](./CODE_OF_CONDUCT.md). By taking part, you agree to follow it. Report violations to info@doocts.com.

---

## Reporting issues

- **Bug**: Use the [bug report](.github/ISSUE_TEMPLATE/bug_report.md) template.
- **Feature request**: Use the [feature request](.github/ISSUE_TEMPLATE/feature_request.md) template.
- **Security vulnerability**: Follow [SECURITY.md](./SECURITY.md). Don't open a public issue.
