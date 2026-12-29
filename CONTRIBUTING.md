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
- **Lists**: A list never reads the database once per row. Read whole tables, or one language's rows, and join them in memory.

---

## Breed data

To add or correct a breed, edit the YAML files in `data/`, following the [data guide](./data/README.md). `pnpm lint:data` checks them, and `pnpm lint` runs it too.

The API is being rebuilt on a database built from `data/` (see the [README](./README.md#this-branch-is-being-rebuilt)). A correction made in `data/` reaches the API when the rebuilt API is released.

---

## Code of conduct

This project follows the [Contributor Covenant Code of Conduct](./CODE_OF_CONDUCT.md). By taking part, you agree to follow it. Report violations to info@doocts.com.

---

## Reporting issues

- **Bug**: Use the [bug report](.github/ISSUE_TEMPLATE/bug_report.md) template.
- **Feature request**: Use the [feature request](.github/ISSUE_TEMPLATE/feature_request.md) template.
- **Security vulnerability**: Follow [SECURITY.md](./SECURITY.md). Don't open a public issue.
