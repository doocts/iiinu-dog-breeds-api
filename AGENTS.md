# AGENTS.md

Guidance for coding agents (and people) contributing to the Iiinu Dog Breeds API. [CONTRIBUTING.md](CONTRIBUTING.md) and [docs/](docs/) are the full references; this file is the short version.

## The project

A public, read-only GraphQL API with structured data on dog breeds in English and Japanese. It runs on Cloudflare Workers with D1 in production (`worker/`) and on Node.js with SQLite for local development (`src/`). [iiinu.io](https://iiinu.io) is a demo site built on it and uses the same public endpoint as everyone else.

This branch rebuilds the API (see the [README](README.md#this-branch-is-being-rebuilt)); for now it serves only `locales` and `meta`.

## Commands

```bash
pnpm install
cp .env.example .env
pnpm prisma:generate                   # Prisma client
pnpm prisma:push && pnpm prisma:seed   # local SQLite database
pnpm start:dev                         # http://localhost:3000/graphql
pnpm lint                              # ESLint and biome check
pnpm format                            # Biome
pnpm typecheck                         # Node side and Worker
pnpm test                              # Vitest (Node)
pnpm test:worker                       # Vitest in workerd with a local D1
```

Run `pnpm lint`, `pnpm typecheck`, `pnpm test` and `pnpm test:worker` before opening a pull request. Do not run the `worker:release`, `worker:deploy` or `worker:sync*` scripts: they change production.

## Rules

- **Everything committed is English**: code, comments, docs, commit messages. Japanese appears only as data (the `ja.yaml` files and examples).
- **Two runtimes, one implementation**: the schema, resolvers, registry and server settings live in `shared/` and are used by both `src/` and `worker/src/`. Change them there once; only runtime-specific code (database client, response cache, start-up) belongs in `src/` or `worker/src/`.
- **Additive schema changes**: the endpoint is public, so add fields rather than rename or remove them.
- **Schema changes**: after editing `prisma/schema.prisma`, run `pnpm prisma:generate` at the root and in `worker/`, then `pnpm prisma:reset` and `pnpm worker:generate`, and commit `worker/migrations/` with the change.
- **Registry**: languages, attribute kinds and breed fields are listed once, in `shared/registry/`; the GraphQL `Locale` enum and the data checks come from it.
- **One name per concept**: the same English term in the Prisma model, the GraphQL type, the seed file and the slug (`breedType` / `BreedType` / `breed-types`). Texts are rows per language, not `xxxEn` / `xxxJa` columns.
- **Breed data**: edit the YAML in `data/` and follow the [data guide](data/README.md); run `pnpm lint:data`. `isHumanReviewed: true` is set only after a person has read the change.
- **Tests**: write a test when you can name the realistic bug it catches. Test behaviour through public entry points (a GraphQL request, an exported helper), not internals. Test logic in `shared/` once there, and only the wiring in each runtime.
- **Names are spelled out** (`response`, not `res`), except terms that are words themselves (`id`, `url`, `api`, `db`, `sql`, `json`) and Hono's `c`.
- **No secrets in the repository.** Configuration comes from `.env` (see `.env.example`) and, for the Worker, from Wrangler secrets.
