![Iiinu Dog Breeds API](./docs/logo.png)

<h1 align="center">Iiinu Dog Breeds API</h1>

<p align="center"><em>A public GraphQL API for dog breed data in English and Japanese.</em></p>

<div align="center">

[![Deploy](https://github.com/doocts/iiinu-dog-breeds-api/actions/workflows/deploy.yml/badge.svg?branch=main)](https://github.com/doocts/iiinu-dog-breeds-api/actions/workflows/deploy.yml)
[![Stars](https://img.shields.io/github/stars/doocts/iiinu-dog-breeds-api?style=flat-square)](https://github.com/doocts/iiinu-dog-breeds-api/stargazers)
[![Fork](https://img.shields.io/github/forks/doocts/iiinu-dog-breeds-api?style=flat-square)](https://github.com/doocts/iiinu-dog-breeds-api/fork)
[![Issues](https://img.shields.io/github/issues/doocts/iiinu-dog-breeds-api?style=flat-square)](https://github.com/doocts/iiinu-dog-breeds-api/issues/new)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](./LICENSE)
[![Contributor Covenant](https://img.shields.io/badge/Contributor%20Covenant-2.1-4baaaa.svg?style=flat-square)](./CODE_OF_CONDUCT.md)

</div>

## This branch is being rebuilt

This branch rebuilds the API with a new GraphQL contract and a new database built from the YAML files in [`data/`](./data/README.md). The new contract breaks the previous one; [docs/migrating-to-v2.md](./docs/migrating-to-v2.md) maps one to the other. The API that `https://api.iiinu.io/graphql` serves today is built from the `main` branch, which keeps running until the rebuilt API replaces it.

## Overview

The Iiinu Dog Breeds API serves structured data on more than 1,000 dog breeds, with every text in both English and Japanese.

[iiinu.io](https://iiinu.io), a dog breed encyclopedia in Japanese and English, reads its breed data from this API alone, so anything you can see there you can also query here.

## Use the API

The endpoint is `https://api.iiinu.io/graphql`. It serves the previous contract until the API rebuilt on this branch is released; the examples in this README and in [docs/](./docs/api.md) use the new contract, so run them against a [local server](#run-it-locally) until then.

- **No sign-up, no API key.** Send a query and get data back.
- **Call it from any browser.** CORS allows every origin.
- **No rate limit.** Cloudflare serves and caches the responses.

Open the endpoint in a browser for a playground where you can browse the schema and run queries. From the command line:

```bash
curl https://api.iiinu.io/graphql \
  -H 'content-type: application/json' \
  -d '{"query":"{ locales { code tag } }"}'
```

## Examples

One breed, in Japanese:

```graphql
query {
  breed(slug: "shiba-inu", locale: JA) {
    name
    reading
    size { name }
    country { name }
    colors { name hexCodes }
    heightCm { min max }
    image { url alt }
  }
}
```

A page of breeds, searched and filtered, with a cursor for the next page:

```graphql
query {
  breeds(search: "terrier", filter: { sizes: ["small"], countries: ["united-kingdom"] }, first: 10) {
    totalCount
    nodes { slug name country { name } }
    pageInfo { hasNextPage endCursor }
  }
}
```

Every value of two attributes, with the breeds that have each, to filter on the client:

```graphql
query {
  sizes(locale: JA) { slug name breedIds }
  coatTypes(locale: JA) { slug name breedCount }
}
```

A breed's place in each kennel club:

```graphql
query {
  breed(slug: "akita") {
    recognitions {
      kennelClub { abbreviation }
      group { name }
      status
      standardNumber
    }
  }
}
```

The [API guide](./docs/api.md) explains ids, languages, paging, filters, kennel clubs, images, errors, limits and caching. The schema itself, with a description of every field, is in the playground.

## The data

Each breed has its names, description, history, features, temperament and health notes in English and Japanese, along with:

- Height, weight and life expectancy
- Attributes to filter by, such as size, country of origin, role, coat colour and pattern, and the shape of the ears, tail and head
- Diseases the breed is prone to
- Its group in eight kennel clubs, including the FCI, the AKC, The Kennel Club and the Japan Kennel Club
- Pictures

Part of the data was written with the help of AI. A person has checked the breeds whose `isHumanReviewed` is `true`; treat the rest with care. If you find a mistake, please [open an issue](https://github.com/doocts/iiinu-dog-breeds-api/issues/new) or send a pull request that edits [`data/`](./data/README.md).

## Run it locally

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

Then open the playground at `http://localhost:3000/graphql`. For the full setup, see [docs/getting-started.md](./docs/getting-started.md).

### Commands

```bash
pnpm start:dev          # Start the local server and restart it on changes
pnpm prisma:generate    # Generate the Prisma client
pnpm prisma:push        # Apply the schema to the local database
pnpm prisma:seed        # Load the data in data/ into the local database
pnpm prisma:reset       # Delete the local database, then push and seed again
pnpm lint               # ESLint, biome check and lint:data
pnpm typecheck          # Type-check the Node side and the Worker
pnpm test               # Vitest (Node)
pnpm test:worker        # Vitest in workerd with a local D1
```

## Stack

| Layer | Technology |
|---|---|
| Runtime | [Hono](https://hono.dev/) on Node.js (local) and Cloudflare Workers (production) |
| GraphQL | [GraphQL Yoga](https://the-guild.dev/graphql/yoga-server) + [@graphql-tools/schema](https://the-guild.dev/graphql/tools) |
| ORM | [Prisma](https://www.prisma.io/) |
| Database | SQLite (local) and [Cloudflare D1](https://developers.cloudflare.com/d1/) (production) |

## Documentation

| Document | Description |
|---|---|
| [API guide](./docs/api.md) | How the API behaves: ids, languages, the breed list, attributes, kennel clubs, errors, limits |
| [Migrating to v2](./docs/migrating-to-v2.md) | The previous contract mapped to this one |
| [Getting started](./docs/getting-started.md) | Run the API and the Worker on your machine |
| [Database](./docs/database.md) | Reset and seed the local database |
| [Data guide](./data/README.md) | Add or correct a breed in `data/` |
| [Contributing](./CONTRIBUTING.md) | Workflow, checks, code standards and how to extend the data |
| [Changelog](./CHANGELOG.md) | Changes to the contract |

## License

[MIT](./LICENSE). The license covers the source code and everything else in this repository, including the breed data and the pictures.
