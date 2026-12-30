# Getting started

This guide sets up the API on your machine. You run it on Node.js, directly or in Docker, and you can also run the Cloudflare Worker locally. Neither needs a database: both answer from the data in `data/`.

## Prerequisites

| Tool | Version |
|---|---|
| Node.js | 26 or later (the version in `.nvmrc`) |
| pnpm | The version in the `packageManager` field of `package.json` |
| Git | Any |

If you use [nvm](https://github.com/nvm-sh/nvm), switch to the version in `.nvmrc`:

```bash
nvm use
```

Node.js 25 and later don't include corepack. Install pnpm with `npm install --global corepack && corepack enable`, or follow [pnpm's installation guide](https://pnpm.io/installation).

## Install

```bash
git clone https://github.com/doocts/iiinu-dog-breeds-api.git
cd iiinu-dog-breeds-api
pnpm install
```

## Start the server

```bash
pnpm start:dev
```

The server reads and checks `data/` when it starts, which takes a few seconds, and stops with every problem listed if the data has any. It listens on `http://localhost:3000` (set `PORT` to change it; see `.env.example`) and restarts when you change a code file. It doesn't watch `data/`: restart it after you edit the data. Open `http://localhost:3000/graphql` in a browser for the playground, and run this query to check it:

```graphql
query {
  locales {
    code
    tag
  }
}
```

## Run with Docker

If you'd rather not install Node.js and pnpm, run the server in a container. You need Docker with Compose.

```bash
docker compose up
```

The first run builds the image. Then the server reads `data/` from your checkout and listens on `http://localhost:3000`, reachable from your machine only. It restarts when you change a code file; restart the container after you edit the data.

The container gets its settings from `docker-compose.yml`, so you don't need a `.env` file, and it can't read one you have. After you change the dependencies, rebuild the image with `docker compose build`.

This setup is for local development. Production runs on Cloudflare Workers.

## Run the Worker locally

Production runs on Cloudflare Workers, with the data bundled into the Worker. To try the same code locally:

```bash
pnpm worker:dev   # http://localhost:8787/graphql
```

`pnpm worker:dev` first builds the data into `worker/generated/dataset.txt` (as `pnpm data:build` does; Git ignores the file), then starts Wrangler. You don't need a Cloudflare account. After you change the data, stop it and run it again. See [worker/README.md](../worker/README.md#the-bundled-data) for how the data reaches the Worker.

## Project structure

```
.
├── data/                    # Seed data as YAML (data/README.md)
├── prisma/
│   ├── schema.prisma        # Database schema
│   ├── dev.db               # Local SQLite database (ignored by Git)
│   └── seeds/               # Seed entry point and the rows it builds
├── shared/                  # Code both runtimes use
│   ├── collation.ts         # The order of names in each language
│   ├── data/                # Reads and checks the YAML data
│   ├── http/                # GraphQL server, query limits, cache rules
│   ├── registry/            # Languages, attribute kinds and breed fields
│   └── schema/              # GraphQL types and resolvers, one module per part
├── src/                     # Node.js runtime (local development)
│   ├── main.ts              # Server entry point
│   ├── app.ts               # Hono app
│   ├── config/              # Environment variables
│   ├── middleware/          # Response cache
│   └── services/            # Prisma client
├── worker/                  # Cloudflare Workers runtime (production)
│   ├── src/                 # Worker entry point, D1 client, monitoring
│   ├── scripts/             # SQL generation, D1 sync, deploy
│   └── migrations/          # Generated schema and seed SQL
└── script/                  # Data checks and JSON Schema generation
```

## Next steps

- [API guide](./api.md): how the API behaves, with examples
- [Migrating to v2](./migrating-to-v2.md): the previous contract mapped to this one
- [Database](./database.md): reset the local database
- [Data guide](../data/README.md): add or correct a breed
- [Contributing](../CONTRIBUTING.md): workflow and checks
