# Contributing to Iiinu Dog Breeds API

This page covers the local setup, the pull request workflow and the code standards.

---

## Getting started

```bash
git clone https://github.com/doocts/iiinu-dog-breeds-api.git
cd iiinu-dog-breeds-api
pnpm install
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
- **Two runtimes**: `src/` (Node.js) and `worker/` (Cloudflare Workers) share the GraphQL schema, the resolvers and the server settings in `shared/`. Change them once, in `shared/`. Only code for one runtime goes in `src/` or `worker/src/`: where the dataset comes from, the response cache and start-up.
- **Data shape changes**: The rows the dataset holds are typed in `shared/dataset/rows.ts`, built in `shared/dataset/build.ts` and read in `shared/schema/snapshot.ts`; change all three together. Nothing else stores them: there is no database, migration or generated file to commit. [docs/dataset.md](./docs/dataset.md) describes the tables.
- **Registry**: The languages (`shared/registry/locales.ts`), the attribute kinds and the breed fields (`shared/registry/attributes.ts`) are each listed once. The GraphQL `Locale` enum and the data checks come from them.
- **Images**: The image host is one constant, `IMAGE_BASE_URL` in `shared/schema/images.ts`. The tables hold each picture's path on the host, so moving the pictures changes that constant, not the data. The path holds the first 16 hex characters of the SHA-256 of the picture's bytes (`breeds/<slug>/<view>.<hash>.png`, made by `breedImagePath` in `shared/dataset/build.ts`), so a replaced picture gets a new URL and browsers can keep each one for good.

---

## Read strategy

The data is small (about a thousand breeds), read-only, and changes only with a release, so the API holds all of it in memory and answers every request from there. These rules keep it that way:

- **One dataset, built from `data/`.** `buildRows` (`shared/dataset/build.ts`) turns the checked YAML into the rows of every table (`shared/dataset/rows.ts`). The Worker bundles those rows as one JSON file that `pnpm data:build` writes ([worker/README.md](./worker/README.md#the-bundled-data)); the Node server builds them when it starts. There is no database.
- **One immutable snapshot per isolate.** The first request a Worker isolate (or the Node process) serves builds the snapshot from the rows (`buildSnapshot` in `shared/schema/snapshot.ts`), indexed for the resolvers, and every later request shares it (`shared/http/graphqlApp.ts`). The build runs synchronously inside that request, so no other request sees it half done; one that fails is not kept, and the next request builds it again.
- **No I/O in resolvers.** Resolvers answer synchronously from the snapshot (or a language's `Reference`), never from a file, a network call or a timer. A new field reads what it needs from `Snapshot`; a new table or column is added to the rows in `buildRows` and read in `buildSnapshot`.
- **The snapshot is immutable.** It is frozen when built, and so is every view of it built later (each language's indexes and breed list, a value's breeds in an order): build a new value from it, never change one in place. `shared/schema/__tests__/snapshot.test.ts` tries to change every value it holds and checks that the languages and orders of one request do not leak into another.

Two limits keep a single document within these bounds. The cost estimate in `shared/http/operationLimits.ts` counts each list with upper bounds of the data (`SIZE_BOUNDS`, `VALUE_BOUNDS`, `BREED_LIST_BOUNDS`, and `listBound` to pick one), and the response budget in `shared/http/responseBudget.ts` stops a document whose response passes about 10 MB, or that is still running 5 seconds after it started (the first request's build of the snapshot does not count). `shared/http/__tests__/sizeBounds.test.ts` loads `data/` and fails when the data outgrows a bound (raise it to about a quarter above what the test reports) or when a list field of the schema has none, and checks that the largest documents in `clientDocuments.ts` pass and those in `abusiveDocuments.ts` do not.

---

## Where behaviour is tested

| What | Where |
|---|---|
| The GraphQL contract: every field, argument and description | `shared/schema/__tests__/schema.test.ts` and its snapshot `__snapshots__/schema.graphql`. Update the snapshot on purpose (`pnpm test -u`) and read the diff. |
| What each part of the schema answers | `shared/schema/__tests__/` (`attributes`, `breed`, `breedList`, `diseases`, `kennelClubs`, `foundation`), against the dataset built from the fixture in `shared/data/__tests__/fixtures/` |
| That the snapshot is immutable and keeps each language and order apart | `shared/schema/__tests__/snapshot.test.ts` |
| The order of names in each language | `shared/__tests__/collation.test.ts` |
| The query limits, and that every graphql example in the docs runs | `shared/http/__tests__/operationLimits.test.ts` |
| The HTTP layer: caching, CORS, errors | `shared/http/__tests__/http.test.ts`, and the wiring in `src/__tests__/app.test.ts` |
| Reading and checking `data/` | `shared/data/__tests__/` |
| The rows built from `data/`, and the dataset file and its version | `shared/dataset/__tests__/` |
| The Worker in workerd, answering from the bundled dataset | `worker/test/` (`pnpm test:worker`) |
| The edge cache's version, and which pictures a release uploads under which keys | `worker/scripts/__tests__/` |

Test behaviour that lives in `shared/` once, there. A runtime's own tests check only its wiring.

---

## Breed data

To add or correct a breed, edit the YAML files in `data/`, following the [data guide](./data/README.md). Then:

| Step | Command | Where CI checks it |
|---|---|---|
| Check the files | `pnpm lint:data` (`pnpm lint` runs it too) | "Lint, typecheck, build and run Node tests" |
| Rewrite the JSON Schemas editors check the files with, and commit `data/schemas/`: they list the slugs, so any added, removed or renamed slug changes them, and so does a change to the registry | `pnpm data:schemas` | "Check that the committed data schemas match the definitions" |
| See the change locally: restart `pnpm start:dev` or `pnpm worker:dev`, which read `data/` when they start | | |
| Run the tests | `pnpm test`, `pnpm test:worker` | "Lint, typecheck, build and run Node tests" and the `pnpm test:worker` step |

The tests run against a small tree of their own, `shared/data/__tests__/fixtures/data/`, not against `data/`. It must hold what the loader requires of any tree: every registered attribute kind's folder (`values.yaml` and `en.yaml`) and every registered language's `locales/<tag>.yaml`. Everything else in it is optional: a breed may leave out any list, and a language other than English may have no files at all.

### Add an attribute kind

1. Add an entry to `ATTRIBUTE_KINDS` in `shared/registry/attributes.ts`: `kind` (the folder name), `typeName`, `description`, `hasReading`, `isTree`, and `columns` (the extra values the kind's `values.yaml` holds, such as `hexCodes`; usually `[]`).
2. Add the breed fields that point at it to `BREED_FIELDS` in the same file, in the order they should appear in `breed.yaml`: `field`, `kind`, `cardinality` (`one` or `many`), `listsBreeds` (exactly one field of each kind is `true`: the field whose breeds the value's `breedIds` lists) and `description`.
3. Add the folder `data/attributes/<kind>/` with `values.yaml`, `en.yaml` and the other languages' files. Set the field in the breeds that have a value; a breed that leaves out a `many` field has none, so the other breeds need no edit.
4. Add the same folder, with at least one value, to the fixture tree `shared/data/__tests__/fixtures/data/attributes/`.
5. In `shared/http/operationLimits.ts`, add the kind to `VALUE_BOUNDS`, and each `many` field to `BREED_LIST_BOUNDS` (typecheck asks for both); `sizeBounds.test.ts` reports what the data holds. Each kind adds about ten fields to the largest document a client sends: if `operationLimits.test.ts` reports that the field limit leaves less than twice that document, raise `GRAPHQL_MAX_FIELDS` by about 20 per kind.
6. Run `pnpm data:schemas` and the tests, and update the schema snapshot (`pnpm test -u`) after reading its diff. The GraphQL type, its list and lookup, the `Breed` field, the `BreedFilter` key, the tables' rows and the data checks all come from the registry.

Nothing else changes: one table of the dataset holds every kind.

### Add a language

1. Add an entry to `LOCALES` in `shared/registry/locales.ts`: `code`, `tag` (BCP 47), `enumName` (the `Locale` enum value) and `hasReading`.
2. Add `data/locales/<tag>.yaml` with the language's name in itself and the words of the image alt text, and the same file to the fixture tree, `shared/data/__tests__/fixtures/data/locales/<tag>.yaml`.
3. Add `<tag>.yaml` files beside the English ones in `data/`, for as many breeds, values, diseases and clubs as you translate. A language file is complete or absent; where it is absent, the API returns the English text and says so with `isFallback`.
4. Run `pnpm data:schemas` and the tests, and update the schema snapshot for the new `Locale` value.

Nothing else changes: texts are rows per language. A language other than English and Japanese sorts with `Intl.Collator`; its index headings are the first letter, or for Korean the initial consonant (`shared/collation.ts`: add a rule there for another script that groups otherwise).

### Add a kennel club

1. Add the club's slug to `data/kennel-clubs/values.yaml`, at the place it should have in the list.
2. Add `data/kennel-clubs/<club>/` with `club.yaml` (slug, abbreviation, and optionally country and website), `groups.yaml` (its groups in order, with `parent` for sections and classes), and `en.yaml` and the other languages' names.
3. Add the club's recognitions to the breeds' `breed.yaml`, in the order of `values.yaml`.
4. Run `pnpm data:schemas` (the breed schema lists the clubs and their groups) and the tests.

No code changes: clubs and their groups are data, and the fixture tree needs none.

### Rename a breed

1. Rename the folder `data/breeds/<old>/` to the new slug, and change `slug` in its `breed.yaml`.
2. Add the old slug to `formerSlugs`, so that `breed(slug:)` and ids made from the old slug still find the breed.
3. Run `pnpm lint:data` and the tests.

A picture's URL holds the slug (`breeds/<slug>/side.<hash>.png` on the image host). The release uploads the pictures under the new slug; the old URLs keep working.

### How a change reaches the API

A change to `data/` is a release like a change to the code. When it is merged into `main`, the Deploy workflow uploads any new or replaced picture to the image host, then builds the dataset from `data/` and deploys the Worker with it bundled, so the data and the code go live together ([worker/README.md](./worker/README.md#the-bundled-data)). To undo a release, roll the Worker back to the previous version: its data comes back with it, and so do the URLs of its pictures.

To add or replace a picture, add or replace `side.png` or `front.png` in the breed's `images/` folder; the file keeps its name. The release publishes it under a new URL ([worker/README.md](./worker/README.md#the-pictures)), and the previous picture stays at its old URL.

The API is being rebuilt (see the [README](./README.md#the-api-is-being-rebuilt)): until the rebuilt API is released, `api.iiinu.io` serves the previous one, and a correction made in `data/` reaches it with that release.

---

## Code of conduct

This project follows the [Contributor Covenant Code of Conduct](./CODE_OF_CONDUCT.md). By taking part, you agree to follow it. Report violations to info@doocts.com.

---

## Reporting issues

- **Bug**: Use the [bug report](.github/ISSUE_TEMPLATE/bug_report.md) template.
- **Feature request**: Use the [feature request](.github/ISSUE_TEMPLATE/feature_request.md) template.
- **Security vulnerability**: Follow [SECURITY.md](./SECURITY.md). Don't open a public issue.
