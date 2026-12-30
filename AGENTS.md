# AGENTS.md

Guidance for coding agents (and people) contributing to the Iiinu Dog Breeds API. [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/](docs/) are the full references; this file is the short version.

## The project

A public, read-only GraphQL API with structured data on dog breeds in English and Japanese. It runs on Cloudflare Workers in production (`worker/`) and on Node.js for local development (`src/`). There is no database: both answer from the YAML in `data/`, which the Worker bundles. [iiinu.io](https://iiinu.io) is a demo site built on it and uses the same public endpoint as everyone else.

The API has been rebuilt with a new contract (see the [README](README.md#the-api-is-being-rebuilt) and [docs/migrating-to-v2.md](docs/migrating-to-v2.md)). [docs/api.md](docs/api.md) explains how it behaves.

## Commands

```bash
pnpm install
pnpm start:dev                         # http://localhost:3000/graphql (reads data/ at start)
pnpm worker:dev                        # http://localhost:8787/graphql (builds the data first)
pnpm lint                              # ESLint and biome check
pnpm format                            # Biome
pnpm typecheck                         # Node side and Worker
pnpm test                              # Vitest (Node)
pnpm test:worker                       # Vitest in workerd, against the bundled data
```

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm test:worker` before opening a pull request. Do not run the `worker:release`, `worker:deploy` or `upload:images` scripts (`upload:images --dry-run` is fine): they change production.

## Rules

- **Everything committed is English**: code, comments, docs, commit messages. Japanese appears only as data (the `ja.yaml` files and examples).
- **Two runtimes, one implementation**: the schema, resolvers, registry and server settings live in `shared/` and are used by both `src/` and `worker/src/`. Change them there once; only runtime-specific code (where the dataset comes from, response cache, start-up) belongs in `src/` or `worker/src/`.
- **Data shape changes**: the dataset's rows are typed in `shared/dataset/rows.ts`, built in `shared/dataset/build.ts` and read in `shared/schema/snapshot.ts`; change them together ([docs/dataset.md](docs/dataset.md)). There is no migration or generated file to commit.
- **Registry**: languages, attribute kinds and breed fields are listed once, in `shared/registry/`; the GraphQL types, the `Locale` enum and the data checks come from it. Adding a kind, a language or a kennel club is described in [CONTRIBUTING.md](CONTRIBUTING.md#breed-data).
- **Read strategy**: there is no database. The rows built from `data/` (`shared/dataset/`) are bundled with the Worker and built by Node at start-up; the first request of an isolate (or the process) builds one frozen in-memory snapshot from them (`shared/schema/snapshot.ts`), which every request shares. Resolvers read only the snapshot and do no I/O. Never change a snapshot value in place. See [CONTRIBUTING.md](CONTRIBUTING.md#read-strategy).
- **Schema snapshot**: `shared/schema/__tests__/__snapshots__/schema.graphql` is the public contract, and every type, field and argument has a description. Update it on purpose and read the diff; graphql blocks in the docs run as tests.
- **Images**: the image host is the constant `IMAGE_BASE_URL` in `shared/schema/images.ts`; the tables hold paths, which hold a hash of each picture's bytes (`breedImagePath` in `shared/dataset/build.ts`).
- **One name per concept**: the same English term in the dataset's table, the GraphQL type, the data folder and the slug (`breedType` / `BreedType` / `breed-types`). Texts are rows per language, not `xxxEn` / `xxxJa` columns.
- **Breed data**: edit the YAML in `data/` and follow the [data guide](data/README.md); run `pnpm lint:data`. `isHumanReviewed: true` is set only after a person has read the change.
- **Tests**: write a test when you can name the realistic bug it catches. Test behaviour through public entry points (a GraphQL request, an exported helper), not internals. Test logic in `shared/` once there, and only the wiring in each runtime.
- **Names are spelled out** (`response`, not `res`), except terms that are words themselves (`id`, `url`, `api`, `db`, `sql`, `json`) and Hono's `c`.
- **No secrets in the repository.** Configuration comes from `.env` (see `.env.example`) and, for the Worker, from Wrangler secrets.
