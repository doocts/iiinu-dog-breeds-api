# Iiinu Dog Breeds API reference

The Iiinu Dog Breeds API serves data on more than 1,000 dog breeds in English and Japanese.

> This reference describes the API on a branch that is [being rebuilt](../README.md#this-branch-is-being-rebuilt): only the queries below. Until the rebuilt API is released, `https://api.iiinu.io/graphql` serves the previous one, whose schema is in its playground.

---

## Overview

| Item | Value |
|---|---|
| Endpoint | `https://api.iiinu.io/graphql` |
| Protocol | GraphQL over HTTP (POST, or GET for queries) |
| CORS | All origins (`*`) |
| Query depth limit | 7 |
| Request body limit | 64 KiB |
| Query size limits | 2,000 tokens, 500 fields, 20 aliases, 20 repeats of one field name |

You fetch all data with GraphQL queries. There are no REST endpoints for data. `GET /health` returns `{"ok":true}` for uptime checks and doesn't read the database.

---

## Playground

The endpoint also serves an interactive GraphQL playground:

```
https://api.iiinu.io/graphql
```

Open it in a browser to browse the schema, run queries and read the generated documentation.

---

## Authentication

The API is public. You don't need a key or a token.

---

## Limits

### Rate Limiting

The API has no rate limit. Cloudflare serves it and caches the responses.

### Query Depth Limit

A query can nest at most 7 levels deep. A deeper query returns a GraphQL validation error.

```graphql
# depth = 1 — fine
query {
  meta {        # 1
    dataVersion
  }
}
```

### Request Body Size

The server rejects a request body larger than 64 KiB with `413 Payload Too Large` before it parses the query.

### Query Size Limits

The server checks every document against these limits before it validates or runs it:

| Limit | Value | How it is counted |
|---|---|---|
| Tokens | 2,000 | Lexical tokens in the whole document |
| Fields | 500 | Field selections, counting a fragment's fields once per spread (and once if nothing spreads it) |
| Aliases | 20 | Aliased fields, counted the same way |
| Repeated fields | 20 | Fields with the same response name in one selection set, including those its fragments add and those merged from same-named parent fields |

The server also rejects a fragment that spreads itself, directly or through other fragments, and a document that defines two fragments with the same name. A document over a limit returns a GraphQL error with `extensions.code` set to `OPERATION_TOO_LARGE`. Over the token limit, you get a syntax error. Every query in this reference fits within these limits, and so does the full introspection query.

---

## Error Handling

### HTTP Errors

| Status | Condition | Response body |
|---|---|---|
| `404 Not Found` | Path other than `/`, `/health` and `/graphql` | `{ "error": "Not Found" }` |
| `413 Payload Too Large` | Request body over 64 KiB | `{ "error": "Payload Too Large" }` |

### GraphQL Errors

When a query is malformed or fails validation, the server returns an `errors` array. The status is HTTP 200 by default. It is 400 when the request sends `Accept: application/graphql-response+json`.

```json
{
  "errors": [
    {
      "message": "Cannot query field \"nonexistent\" on type \"Meta\". Did you mean \"dataVersion\"?",
      "locations": [{ "line": 3, "column": 5 }],
      "extensions": { "code": "GRAPHQL_VALIDATION_FAILED" }
    }
  ]
}
```

A server-side failure, such as a database error, returns an error with a generic message. It never returns empty data. The server doesn't cache responses that contain `errors`.

```json
{ "errors": [{ "message": "Unexpected error.", "path": ["meta", "dataVersion"] }], "data": null }
```

---

---

## Queries

### locales

The languages the data is written in, in a stable order. `code` is the value of the `Locale` enum, `tag` the BCP 47 language tag and `endonym` the language's name in itself.

```graphql
query {
  locales {
    code
    tag
    endonym
  }
}
```

```json
{
  "data": {
    "locales": [
      { "code": "EN", "tag": "en", "endonym": "English" },
      { "code": "JA", "tag": "ja", "endonym": "日本語" }
    ]
  }
}
```

### meta

`dataVersion` changes with every release of the data. A client that caches answers can keep them until it changes. `releasedAt` is when the release was published. Both are null in a database no release has loaded.

```graphql
query {
  meta {
    dataVersion
    releasedAt
  }
}
```

### Attributes

Each attribute kind has a list and a lookup by slug: `sizes` and `size(slug:)`, `breedTypes`, `statuses`, `roles`, `coatTypes`, `bodyShapes`, `headShapes`, `legLengths`, `countries`, `colors`, `patterns`, `eyeColors`, `earTypes` and `tailTypes`. A list comes in the order of the data file (`position`). Every value has a `name` and a `description` in the language asked for, `breedIds` and `breedCount`, and `translatedLocales`, `isFallback` and `translations(locales:)`. A value without a text in the language returns the English one with `isFallback: true`. Colors and eye colors have `hexCodes`; countries have `isoCode` and `kind`. Countries and roles form a tree with `parent`, `children` and `ancestors`, and their `breedIds` and `breedCount` include the breeds of every value below unless you pass `includeDescendants: false`. Every kind has an `unknown` value, which means the breed was looked into and the value is not known.

```graphql
query {
  countries(locale: JA) {
    slug
    name
    kind
    children { slug }
    breedCount
  }
}
```

### breed

`breed(slug:)` returns one breed, or null. A breed whose slug changed is still found by its former slug and returns its current `slug` and `id`. Texts (`name`, `description`, `history` …) are in the language asked for; one the breed does not have is null, never an empty text. A breed without texts in the language returns the English ones with `isFallback: true`, and `isHumanReviewed` is that of the texts returned. `updatedAt` is the later of the day the breed's values that do not depend on the language changed and the day the texts returned changed; `translations(locales:)` gives each language's texts with their own date. `translatedLocales` lists the languages with texts of their own, and `translations(locales:)` returns each language's texts with its own marks.

- `alternativeNames(locales:)` returns the names of the language asked for by default. A language without names of its own returns none, never the English ones.
- The attribute fields hold the values as an attribute list returns them: a single-valued field (`size`, `country` …) is null when it has not been recorded, and a multi-valued field (`colors`, `roles` …) and `diseases` are lists in the data's order.
- `images` lists the pictures side view first; `image(view:)` returns one view (`SIDE` by default), or null when the breed has no picture from it. Each has its `url`, `width`, `height`, `contentType` and an `alt` text in the language asked for.
- `recognitions(kennelClubs:)` lists the breed's place in each kennel club, in the clubs' order: the `kennelClub`, the `group` (null when the club files the breed in none), the `status` (`RECOGNIZED`, `PROVISIONAL`, `FOUNDATION_STOCK` or `MISCELLANEOUS`) and the `standardNumber`, which breeds can share. Pass club slugs to return only those clubs.
- `heightCm` and `weightKg` are ranges whose ends can be null on their own; the range is null when neither end is known. `lifeExpectancyYears` is a typical value.

```graphql
query {
  breed(slug: "shiba-inu", locale: JA) {
    name
    reading
    alternativeNames { name locale }
    size { slug name }
    colors { slug name }
    image { url width height alt }
    heightCm { min max }
    isFallback
  }
}
```

### breeds

`breeds` returns breeds a page at a time as a Relay connection: `edges` (each with its `node` and `cursor`), `nodes`, `pageInfo` and `totalCount`, the number of breeds that match on every page. Page forward with `first` and `after` or backward with `last` and `before`; `first` defaults to 100, and `first` and `last` go up to 2,000. `orderBy` takes `NAME` (the alphabetical order of the language asked for, the default) or `UPDATED_AT` (the date `updatedAt` returns, ties by slug), each `ASC` or `DESC`. A cursor is opaque, works only with the order and language it was made with, and still points between the same breeds after a data release. Passing `first` and `last` together, a size outside 0 to 2,000 or a cursor the API did not make is an error with the code `BAD_USER_INPUT`.

- `search` matches part of the breed's name, reading or other names in the language asked for, or of its English name. Both sides are folded first: full-width and half-width forms alike, hiragana as katakana, Latin letters without accents and in any case; kana keep their voicing marks. A blank search matches every breed.
- `filter` has one key per attribute kind (`sizes`, `countries`, `roles` …) plus `diseases`, `recognizedBy` (kennel club slugs), `kennelClubGroup` (`{ kennelClub, slug }`, which includes the groups below) and `isHumanReviewed`. A breed must match every key and any slug of a key. A key that is left out or empty does not narrow the breeds; a slug that is not a value matches none. `countries` includes the countries below each one unless `includeDescendantCountries` is false; `roles` always includes the roles below.

Every attribute value, disease, kennel club and group has a `breeds` connection too, with the same paging and order: the breeds `breedIds` lists, in the language of the root field. For a kennel club, the breeds it recognizes.

```graphql
query {
  breeds(search: "spitz", filter: { sizes: ["small"], countries: ["asia-continent"] }, first: 20, locale: JA) {
    totalCount
    nodes { slug name size { name } }
    pageInfo { hasNextPage endCursor }
  }
  size(slug: "large") {
    breeds(first: 5, orderBy: { field: UPDATED_AT, direction: DESC }) { nodes { name updatedAt } }
  }
}
```

### Kennel clubs

`kennelClubs` lists the clubs in the order of the data file, and `kennelClub(slug:)` finds one. A club has its `abbreviation`, `name` (with `translatedLocales` and `isFallback`), `country` (null for an international club) and `websiteUrl`, and `groups`, its top-level groups. A group has `children` and `parent`, a `description`, and `breedIds` and `breedCount`, which include the breeds of every group below it. A group's slug is unique within its club only, so its `id` holds both. Groups have `translatedLocales`, `isFallback` and `translations(locales:)` like attribute values.

```graphql
query {
  kennelClub(slug: "fci", locale: JA) {
    name
    groups {
      slug
      name
      breedCount
      children { slug name breedCount }
    }
  }
}
```

### Diseases

`diseases` and `disease(slug:)` return the same fields as an attribute, plus `reading`, `indexHeading` and `sources`: the sources the language cites itself. A language that cites none, or shows the English text, returns `[]`.

### node

`node(id:)` finds any object by the `id` it returned. An id is opaque and made from the type and the slug, so it stays the same across data releases unless the slug changes; an id made from a breed's former slug still finds the breed. An id the API did not make, or one whose object is gone, returns null rather than an error.

---

## Making Requests

Send a query with HTTP POST and a JSON body. A query also works with GET and a `query` URL parameter. The server caches successful results for both methods until the data changes and marks an answer from the cache with `X-Cache: HIT`. Other URL parameters, such as a cache buster, don't change the cache key. The `Accept` header does, because it decides whether the response is `application/json` or `application/graphql-response+json`.

```typescript
const response = await fetch('https://api.iiinu.io/graphql', {
  method: 'POST',
  headers: {
    'Content-Type': 'application/json',
  },
  body: JSON.stringify({ query: '{ locales { code tag } }' }),
});

const { data, errors } = await response.json();
```

---

## Schema Introspection

The endpoint supports standard GraphQL introspection. Use it to read the schema from code or to generate TypeScript types.

```graphql
query {
  __type(name: "LocaleInfo") {
    fields { name type { name kind } }
  }
}
```

With a tool like [GraphQL Code Generator](https://the-guild.dev/graphql/codegen):

```bash
npx graphql-code-generator --schema https://api.iiinu.io/graphql
```
