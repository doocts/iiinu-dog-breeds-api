# worker/

Cloudflare Workers source for the Iiinu Dog Breeds API.

To run the Worker locally, see [Run the Worker locally](../docs/getting-started.md#run-the-worker-locally).

## The bundled data

The Worker has no database: the data ships inside it. `pnpm data:build` (`scripts/build-dataset.ts`) reads `data/`, checks it as `pnpm lint:data` does, builds the rows of the dataset (`shared/dataset/build.ts`) and writes them, with the dataset's version and the time they were built, as one JSON file: `generated/dataset.txt`, which Git ignores. The version is the first 16 hex characters of the SHA-256 of the rows, so it changes whenever any value does and is the same on every machine for the same data. When the file already holds that version, it is left as it is, build time included.

Wrangler bundles the file as a Text module (its default rule for `.txt`), so the bundle holds the JSON as one string. Nothing parses it while an isolate starts; the first request the isolate serves parses it (`src/dataset.ts`) and builds the snapshot from it (`shared/schema/snapshot.ts`), which every later request in the isolate shares. The snapshot keeps the row objects it uses, which is most of them (about 13 MB of heap, measured in Node), and drops the parsed dataset around them. The JSON string itself stays in memory for the isolate's lifetime: a bundled module's text cannot be freed, and V8 stores text with Japanese in it at two bytes a character, so it holds about twice the file's size. Bundling more data costs memory in every isolate twice over, as text and as snapshot.

`pnpm worker:dev`, `pnpm test:worker` and `pnpm worker:deploy` each build the file before they bundle the Worker, so none of them bundles data older than `data/`, and each stops with the data's problems if it has any. A plain `wrangler dev` or `wrangler deploy` skips that step: it fails when the file is missing and bundles whatever file is there otherwise, so use the scripts.

## Releases

Production is released only by the [Deploy workflow](../.github/workflows/deploy.yml): a push to `main` that changes more than documentation runs CI and, when it passes, `pnpm upload:images` and then `pnpm worker:release` in the `production` environment. Start the workflow by hand to release `main` again. Forks run CI but skip the release, and pull requests never run the Deploy workflow.

The `production` environment holds:

| Name | Kind | What it is |
|---|---|---|
| `CLOUDFLARE_ACCOUNT_ID` | Variable | The Cloudflare account. Both steps use it. |
| `CLOUDFLARE_API_TOKEN_API` | Secret | An API token from the "Edit Cloudflare Workers" template, for `wrangler deploy`. |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | Secrets | An R2 API token with **Object Read & Write** on the `iiinu-io` bucket only (R2, Manage API tokens), for the picture upload. Its access key id and secret access key are the S3 credentials. |

A change to the data is a release like any other: the data is bundled with the code, so both change in one deploy, with no step in between where one is new and the other old. Rolling the Worker back to an earlier version (Cloudflare keeps the recent ones; see [rollbacks](https://developers.cloudflare.com/workers/configuration/versions-and-deployments/rollbacks/)) brings back that version's data with its code.

## The pictures

The breed pictures are not in the bundle. They are served from the R2 bucket `iiinu-io` at `IMAGE_BASE_URL` (`https://images.iiinu.io/`), with `cache-control: public, max-age=31536000`. A picture's path holds the first 16 hex characters of the SHA-256 of its bytes (`breeds/<slug>/<view>.<hash>.png`, made by `breedImagePath` in `shared/dataset/build.ts`), so a changed picture has a new path and the object at a path never changes.

`pnpm upload:images` (`scripts/upload-images.ts`, logic in `scripts/images.ts`) runs in the Deploy workflow before `worker:release`, so the API never returns a URL with no file behind it. It reads `data/` with the same loader as the dataset build and, through R2's S3-compatible API, lists the keys already in the bucket (ListObjectsV2 under `breeds/`, 1,000 a page) and uploads the pictures whose key is not among them with `Content-Type: image/png` and `Cache-Control: public, max-age=31536000, immutable`, 16 at a time, retrying network errors, 429 and 5xx answers. It never deletes or overwrites an object: old paths keep serving cached pages, earlier Worker versions after a rollback and links from elsewhere. Without `CLOUDFLARE_ACCOUNT_ID`, `R2_ACCESS_KEY_ID` and `R2_SECRET_ACCESS_KEY`, or on any failure, it exits 1 and the release does not run: a failed listing stops it before any upload, and failed uploads are reported with the keys it could not handle. `pnpm upload:images --dry-run` needs no credentials: it lists every picture's key without contacting the bucket.

## Release order

`pnpm worker:release` runs `worker:deploy` (`scripts/deploy.ts`), which:

1. **Builds the data**, as `data:build` does (above).
2. **Deploys** the Worker with `CACHE_VERSION` set to the first 16 hex characters of `sha256(the dataset's version + the source files under shared/ and worker/src/)` and `SENTRY_RELEASE` set to the commit.

The response cache key includes `CACHE_VERSION`, so a release that changes the data, the schema, the resolvers or the Worker's HTTP layer orphans every entry cached by the previous one. No tracked file is edited. `pnpm worker:dev` sets `CACHE_VERSION` the same way, so a local restart after a change does not answer from the old local cache; the value in `wrangler.toml` is only the default for a plain `wrangler dev`.

## Compatibility date

`compatibility_date` in `wrangler.toml` must not be newer than the workerd under `@cloudflare/vitest-plugin` supports (the Worker tests fail at start-up otherwise), so the tests run with the same runtime flags as production. graphql-yoga 5.24 and later need `FinalizationRegistry`, so the date must stay on or after 2025-05-05 (`enable_weak_ref`). When you raise it, review the [compatibility flags](https://developers.cloudflare.com/workers/configuration/compatibility-flags/) that turn on in between, run `pnpm test:worker` and a `wrangler dev` smoke test, and check the error rate right after the deploy.

The Worker's runtime and binding types (`worker-configuration.d.ts`, not committed) are generated from `wrangler.toml` by `pnpm --dir worker types`. `pnpm install` and `pnpm typecheck` regenerate them, so they always match the compatibility date, the flags and the bindings.

## Error reporting

The Worker can send errors, and only errors, to [Sentry](https://sentry.io) (`src/monitoring.ts`): no tracing, no user data, no cookies, bodies or query strings; of the request headers only the User-Agent. Errors the app catches are logged with `console.error`, and those lines are what gets sent. The same lines are kept in Cloudflare's Workers Logs (`[observability]` in `wrangler.toml`), which records console output only, not a line for every request. A request whose caller hangs up before the answer ("The client has disconnected") is not sent to Sentry: it is not a fault of the API.

Nothing is sent unless a DSN is configured, so local development and forks report nothing.

| Variable | Where | Value |
|---|---|---|
| `SENTRY_DSN` | Worker secret (`pnpm --dir worker exec wrangler secret put SENTRY_DSN`) | The Sentry project's DSN. Never commit it. |
| `SENTRY_ENVIRONMENT` | Worker variable or secret | `production`, `staging`, ... Defaults to `production`. |
| `SENTRY_RELEASE` | Set by `scripts/deploy.ts` | The deployed commit. Events and source maps are matched by it. |

For local runs, put them in `worker/.dev.vars` (gitignored) only when you want to test the reporting itself.

`pnpm worker:deploy` uploads the bundle's source maps to Sentry for that release when `SENTRY_AUTH_TOKEN`, `SENTRY_ORG` and `SENTRY_PROJECT` are set in the shell that runs it, so stack traces point at the TypeScript sources. Without them the deploy goes ahead and uploads nothing.
