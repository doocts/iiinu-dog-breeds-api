# worker/

Cloudflare Workers source for the Iiinu Dog Breeds API.

To run the Worker with a local D1 database, see [Run the Worker locally](../docs/getting-started.md#run-the-worker-locally).

## Releases

Production is released only by the [Deploy workflow](../.github/workflows/deploy.yml): a push to `main` that changes more than documentation runs CI and, when it passes, `pnpm worker:release` in the `production` environment. Start the workflow by hand to release `main` again. The environment holds the secret `CLOUDFLARE_API_TOKEN_API` (the "Edit Cloudflare Workers" template plus D1 Edit) and the variable `CLOUDFLARE_ACCOUNT_ID`. Forks run CI but skip the release.

A change to the data reaches D1 the same way, so commit the SQL that `pnpm worker:generate` writes. While the sync recreates the tables, D1 answers no queries, so requests that miss the response cache fail until it ends. That time grows with the size of the seed.

## Release order

`pnpm worker:release` always runs these steps in this order:

1. **Sync D1** (`worker:sync:force`, `scripts/sync-d1.ts`): compares the hash of `migrations/0001_init.sql` + `migrations/0002_seed.sql` with the `dataVersion` stored in D1 and, only if they differ, recreates the schema and loads the seed. On a first run, D1 has no `_meta` table or row yet. If the stored version can't be read for any other reason, such as an authentication or network error, the sync stops before it drops anything. The reset, the load and the new `dataVersion` go to D1 as one file, which D1 imports as a whole. D1 answers no queries while the import runs, so the Worker never reads (or caches) the emptied tables, but its requests that miss the response cache fail in that time. A failed import returns D1 to the old data and its version. Inside the file, the sync removes the stored version and release time and writes the new version, with the time of the release as `releasedAt`, only if the load left breeds in D1, so a load that empties D1 never keeps a version that a later release would skip on, even one that releases the version D1 held before.
2. **Deploy** (`worker:deploy`, `scripts/deploy.ts`): deploys the Worker with `CACHE_VERSION` set to the first 16 hex characters of `sha256(0001_init.sql + 0002_seed.sql + the source files under shared/ and worker/src/)`.

The response cache key includes `CACHE_VERSION`, so deploying after the sync orphans every entry cached from the old data. The version is computed from committed files; nothing in the working tree is edited. The `CACHE_VERSION` in `wrangler.toml` is only the local development default.

Any change to the data, the schema, the resolvers or the Worker's HTTP layer changes the version, so a release never serves responses cached by an older build.

Between the two steps, the Worker that is still running keeps the values it cached from the old data, such as each language's breed list, for the life of its isolate. When a release removes a breed, a page of breeds that would hold it fails in that window (`Unexpected error.`), because the breed's rows are read from the new data and are gone; other pages, and the same page after the deploy, answer as usual. The Worker does not skip such a breed, because that would read a breed table for every page before building it, even for pages that ask for nothing but slugs.

## Compatibility date

`compatibility_date` in `wrangler.toml` must not be newer than the workerd under `@cloudflare/vitest-plugin` supports (the Worker tests fail at start-up otherwise), so the tests run with the same runtime flags as production. graphql-yoga 5.24 and later need `FinalizationRegistry`, so the date must stay on or after 2025-05-05 (`enable_weak_ref`). When you raise it, review the [compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) that turn on in between, run `pnpm test:worker` and a `wrangler dev` smoke test, and check the error rate right after the deploy.

The Worker's runtime and binding types (`worker-configuration.d.ts`, not committed) are generated from `wrangler.toml` by `pnpm --dir worker types`. `pnpm install` and `pnpm typecheck` regenerate them, so they always match the compatibility date, the flags and the bindings.

## Error reporting

The Worker can send errors, and only errors, to [Sentry](https://sentry.io) (`src/monitoring.ts`): no tracing, no user data, no cookies, bodies or query strings; of the request headers only the User-Agent. Errors the app catches are logged with `console.error`, and those lines are what gets sent. The same lines are kept in Cloudflare's Workers Logs (`[observability]` in `wrangler.toml`), which records console output only, not a line for every request. A request whose caller hangs up before the answer ("The client has disconnected") is not sent to Sentry: it is not a fault of the API.

When D1 sheds load ("D1 DB is overloaded"), each query is retried up to three times, with waits that reach across most of D1's 10-second window (`src/d1Retry.ts`), before it fails. To keep such bursts rare, the reference tables (attributes, diseases, kennel clubs, their translations, and the language and field lists; not Breed or the tables keyed by breed) are read once per isolate and kept in memory for as long as `CACHE_VERSION`, the data version the edge cache is keyed by, stays the same (`src/referenceCache.ts`). The values the schema builds from whole tables, the reference indexes, every value's, club's and group's list of breeds and each language's breed list keys (what `breeds` orders, filters and searches by), are kept the same way (`src/valueCache.ts`), so a request that finds them reads nothing from D1, and the cached values cannot be changed by the requests that read them; a breed's own rows are read on every request, for the breeds asked for only. One overload that still gets through is logged by several layers (the D1 adapter, GraphQL Yoga, the resolver); all of those reports share one Sentry fingerprint, `d1-overloaded`, so a burst shows up as a single issue.

Nothing is sent unless a DSN is configured, so local development and forks report nothing.

| Variable | Where | Value |
|---|---|---|
| `SENTRY_DSN` | Worker secret (`pnpm --dir worker exec wrangler secret put SENTRY_DSN`) | The Sentry project's DSN. Never commit it. |
| `SENTRY_ENVIRONMENT` | Worker variable or secret | `production`, `staging`, ... Defaults to `production`. |
| `SENTRY_RELEASE` | Set by `scripts/deploy.ts` | The deployed commit. Events and source maps are matched by it. |

For local runs, put them in `worker/.dev.vars` (gitignored) only when you want to test the reporting itself.

`pnpm worker:deploy` uploads the bundle's source maps to Sentry for that release when `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` are set in the shell that runs it, so stack traces point at the TypeScript sources. Without them the deploy goes ahead and uploads nothing.

## Database reads

`src/db.ts` reads through a [D1 session](https://developers.cloudflare.com/d1/best-practices/read-replication/) (`first-unconstrained`). With read replication turned on for the database, each request reads from the nearest replica; with it off, everything goes to the primary. The API only reads, so no bookmark is passed between requests.
