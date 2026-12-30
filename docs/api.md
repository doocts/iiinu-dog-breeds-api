# Iiinu Dog Breeds API guide

The Iiinu Dog Breeds API serves data on more than 1,000 dog breeds in English and Japanese, over GraphQL. This guide explains how the API behaves. The schema, with a description on every type, field and argument, is in the playground and in [`shared/schema/__tests__/__snapshots__/schema.graphql`](../shared/schema/__tests__/__snapshots__/schema.graphql).

> This guide describes the [rebuilt API](../README.md#the-api-is-being-rebuilt). Until the rebuilt API is released, `https://api.iiinu.io/graphql` serves the previous one; [migrating-to-v2.md](./migrating-to-v2.md) maps the previous contract to this one.

---

## Overview

| Item | Value |
|---|---|
| Endpoint | `https://api.iiinu.io/graphql` |
| Protocol | GraphQL over HTTP (POST, or GET for queries) |
| Authentication | None |
| CORS | All origins (`*`) |
| Languages | English (`EN`) and Japanese (`JA`) |
| Limits | See [Limits](#limits) |

You fetch all data with GraphQL queries. There are no REST endpoints for data. `GET /health` returns `{"ok":true}` for uptime checks and doesn't read the data.

Open the endpoint in a browser for a playground where you can browse the schema and run queries.

---

## Making requests

Send a query with HTTP POST and a JSON body, or with GET and a `query` URL parameter.

```typescript
const response = await fetch("https://api.iiinu.io/graphql", {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ query: "{ locales { code tag endonym } }" }),
});
const { data, errors } = await response.json();
```

The endpoint supports introspection, so tools such as [GraphQL Code Generator](https://the-guild.dev/graphql/codegen) can generate types from it:

```bash
npx graphql-code-generator --schema https://api.iiinu.io/graphql
```

---

## Ids and `node`

Everything is keyed by its slug (`shiba-inu`, `black`, `fci`). A lookup by slug is the usual way in: `breed(slug:)`, `size(slug:)`, `country(slug:)`, `kennelClub(slug:)` and so on.

Every object that implements `Node` also has an `id`: an opaque string made from its type and slug. `black` is both a color and an eye color, so the two have different ids. A kennel club group's id holds its club too, since two clubs can have groups with the same slug. Treat ids as opaque; they stay the same across data releases unless the slug they are made from changes.

`node(id:)` returns the object with that id. An id the API did not make, or one whose object no longer exists, returns null rather than an error.

```graphql
query {
  node(id: "QnJlZWQ6c2hpYmEtaW51", locale: JA) {
    id
    ... on Breed { slug name }
  }
}
```

A breed whose slug changed is still found by its former slug, both by `breed(slug:)` and by `node(id:)` with an id made from the former slug. Either way it returns the current `slug` and `id`.

---

## Languages and fallback

`locales` lists the languages the data is written in, in a stable order: `code` (the value of the `Locale` enum), `tag` (the BCP 47 tag) and `endonym` (the language's name in itself, for a language switcher).

```graphql
query {
  locales { code tag endonym }
}
```

Every root field that returns text takes `locale` (default `EN`). Nested fields have no `locale` of their own: everything below a root field is in that field's language, so two aliased root fields in two languages never mix. A value that is not a `Locale` is a validation error.

A row that has no text in the language asked for returns the English text, and says so:

- `isFallback` is true when the texts returned are the English ones.
- `translatedLocales` lists the languages that have their own text.
- `translations(locales:)` returns the texts of each language asked for (every language when left out), each with its own `isFallback`.

Breeds, attribute values, diseases and kennel club groups have all three; kennel clubs have `isFallback` and `translatedLocales`. A translation is all or nothing: a language either has its own text for a row or uses the English one, never a mix of the two.

Two things are never filled in from English: a breed's `alternativeNames` (the names the breed goes by in a language) and a disease's `sources` (the sources that language's text cites). A language without its own returns `[]`.

A text that is absent is null, never an empty string. A list with nothing in it is `[]`.

---

## Breeds

`breed(slug:)` returns one breed, or null.

```graphql
query {
  breed(slug: "shiba-inu", locale: JA) {
    name
    reading
    alternativeNames { name locale }
    description
    size { slug name }
    country { slug name ancestors { name } }
    colors { slug name hexCodes }
    heightCm { min max }
    weightKg { min max }
    lifeExpectancyYears
    isHumanReviewed
    updatedAt
  }
}
```

- **Names.** `name` is the breed's name in the language; `reading` is how it reads where the language writes one (katakana in Japanese, null in English); `indexHeading` is the heading an index lists it under (such as カ or K). `alternativeNames(locales:)` returns other names, in the language asked for by default.
- **Texts.** `description`, `history`, `features`, `traits`, `health`, `notes` and `origin`.
- **Attributes.** One field per attribute field: `size`, `kennelClubSize` (the size kennel clubs give, next to `size` from the weight), `breedType`, `status`, `coatType`, `bodyShape`, `headShape`, `legLength` and `country` hold one value or null; `roles`, `colors`, `patterns`, `eyeColors`, `earTypes` and `tailTypes` hold lists in the data's order. `diseases` lists the diseases the breed is prone to.
- **Measurements.** `heightCm` and `weightKg` are ranges whose ends can each be null; the range is null when neither end is known. `lifeExpectancyYears` is a typical value.
- **Review and dates.** `isHumanReviewed` is true when a person has read the breed's texts in the language asked for. Part of the data was written with the help of AI, so treat unreviewed texts with care. `updatedAt` is the later of the day the breed's values changed and the day its texts in the language changed; `translations(locales:)` gives each language's texts with their own date and review mark.
- **Recognitions.** `recognitions(kennelClubs:)`: see [Kennel clubs](#kennel-clubs-and-recognitions).
- **Images.** `images` and `image(view:)`: see [Images](#images).

### `unknown` and null

Every attribute kind has a value with the slug `unknown`. The two mean different things:

- `unknown` means the breed was looked into and the value is not known, as for the breed type of a breed whose records were lost.
- null (or a value missing from a list) means the value has not been recorded yet.

`unknown` is an ordinary value: it has a name, it appears in the attribute lists, and you can filter by it.

---

## The breed list

`breeds` returns breeds a page at a time as a [Relay connection](https://relay.dev/graphql/connections.htm): `edges` (each with its `node` and `cursor`), `nodes` (the same breeds without cursors), `pageInfo` and `totalCount`, the number of breeds that match on every page.

```graphql
query {
  breeds(
    search: "spitz"
    filter: { sizes: ["small", "medium"], countries: ["asia-continent"] }
    orderBy: { field: NAME, direction: ASC }
    first: 20
    locale: JA
  ) {
    totalCount
    nodes { slug name size { name } }
    pageInfo { hasNextPage endCursor }
  }
}
```

### Paging

- Page forward with `first` and `after`, or backward with `last` and `before`. `after` and `before` together return the breeds between the two cursors.
- Or jump to a page by number with `first` and `offset`: see [Page numbers](#page-numbers).
- `first` defaults to 100 when neither `first` nor `last` is given. Both go up to 2,000, so one page can hold every breed.
- `first` and `last` together, a size outside 0 to 2,000, or a cursor the API did not make is an error with the code `BAD_USER_INPUT`.
- `hasNextPage` and `hasPreviousPage` are exact in both directions. `first: 0` returns no breeds, null cursors and the full `totalCount`.

### Page numbers

`offset` skips that many breeds from the start of the list (searched, filtered and ordered), then `first` returns the page. With `totalCount`, that is enough for numbered pages: page `n` of `size` breeds is `first: size, offset: (n - 1) * size`, and there are `ceil(totalCount / size)` pages.

```graphql
query {
  breeds(filter: { sizes: ["small"] }, orderBy: { field: HEIGHT }, first: 20, offset: 40, locale: JA) {
    totalCount
    nodes { slug name heightCm { min max } }
    pageInfo { hasNextPage hasPreviousPage endCursor }
  }
}
```

- `offset` is 0 or more and goes only with `first`. Passing it with `last`, `after` or `before`, or without `first`, is a `BAD_USER_INPUT` error.
- An offset at or past the end returns no breeds, with the full `totalCount`; `hasPreviousPage` is true when there are breeds before it.
- The cursors of an offset page work as any others: pass its `endCursor` as `after` (without `offset`) to go on from it.
- `offset` costs nothing of its own: an offset page counts toward the [limits](#limits) as the same page from the start does.

Prefer cursors when you walk through a list (infinite scroll, "next" links, an export): a cursor holds a breed's place, so the next page neither repeats nor skips a breed when a data release adds or removes breeds in between, while an offset just counts again. Use `offset` where a page has to be reached by its number, such as a `?page=3` link.

### Order

`orderBy` takes a `field` and a `direction` (`ASC` by default):

- `NAME` (the default): the alphabetical order of the language asked for, letter by letter as dictionaries order it: spaces, punctuation and symbols (middle dots, hyphens, apostrophes, full stops, brackets, equals signs …) are ignored (Bulldog comes before Bull Terrier, German Spitz Klein before German Spitz (Mittel)), and decide only between names that are otherwise the same. In Japanese it is the order of the reading under the gojūon row headings (the long vowel mark ー reads as the vowel before it); breeds without a Japanese text, which return their English name, come after the Japanese ones.
- `UPDATED_AT`: the date `updatedAt` returns in the language asked for, breeds of the same date by slug.
- `HEIGHT` and `WEIGHT`: the breed's `heightCm` or `weightKg`, by the range's `min`, or by its `max` when only that is known. Breeds of the same height or weight come in the `NAME` order of the language asked for, then by slug.

| Field | `ASC` | `DESC` |
|---|---|---|
| `NAME` | A to Z (in Japanese, by the reading) | Z to A |
| `UPDATED_AT` | Oldest first | Newest first |
| `HEIGHT` | Shortest first, unknown heights last | Tallest first, unknown heights last |
| `WEIGHT` | Lightest first, unknown weights last | Heaviest first, unknown weights last |

`DESC` is the exact reverse of `ASC`, ties included, with one exception: breeds whose height (for `HEIGHT`) or weight (for `WEIGHT`) is not known come last in both directions. Among themselves they stay in reverse order too, so `DESC` reverses the breeds with a value and, after them, the breeds without one.

### Cursors

A cursor is opaque. It works only with the order, direction and language it was made with; using it with another is a `BAD_USER_INPUT` error. A cursor holds the breed's place in the order (for `HEIGHT` and `WEIGHT`, its height or weight and its name), not an offset, so after a data release it still points between the same breeds, even when its own breed has been removed.

### Search

`search` matches every name, reading and other name of the breed in any language, whatever `locale` asks for. Breed names are proper nouns, and people search with the name they know: on English results `しば` or `ｼﾊﾞ` finds the Shiba Inu by its Japanese reading, and on Japanese results `german shepherd` finds ジャーマン・シェパード・ドッグ by its English name. The breeds that match still answer in the language asked for, in the order asked for (search does not rank them), and their cursors belong to that order and language. Each name is folded first, and so is the search: full-width and half-width forms alike, hiragana as katakana, Latin letters without accents and in any case, and every run of spaces, punctuation and symbols (middle dots, hyphens, apostrophes, full stops …) as one space. Kana keep their voicing marks (シバ is not シハ). A breed matches when the search is part of one of its names folded that way (`ハウンド` finds グレイハウンド, `st bernard` finds St. Bernard), or, without the spaces and marks, when it is part of the name without them that starts at the start of one of its words: ジャーマンシェパード finds ジャーマン・シェパード and `germanshepherd` finds German Shepherd Dog, but `españ` does not find the end of Aqualate and the start of Spaniel. A mark at either end of the search stands for the end or start of a word (`o-` finds Alano Español but not Yorkshire), and marks alone for a break between words. A blank search matches every breed. Descriptions are not searched.

```graphql
query {
  english: breeds(search: "しば", locale: EN) {
    nodes { slug name }
  }
  japanese: breeds(search: "shiba", locale: JA) {
    nodes { slug name reading }
  }
}
```

Each finds breeds by their names in the other language (the Shiba Inu, the Sanin Shiba, the Mino Shiba …); the first answers in English and the second in Japanese.

### Filter

`filter` takes slugs:

- one key per attribute kind: `sizes`, `breedTypes`, `statuses`, `roles`, `coatTypes`, `bodyShapes`, `headShapes`, `legLengths`, `countries`, `colors`, `patterns`, `eyeColors`, `earTypes`, `tailTypes`;
- `diseases`;
- `recognizedBy`: kennel club slugs;
- `kennelClubGroup`: `{ kennelClub, slug }`, a club's group together with the groups below it;
- `isHumanReviewed`: the review mark of the texts in the language asked for.

A breed must match every key given (AND), and any slug within a key (OR). A key that is left out, null or an empty list does not narrow the breeds, so a form can send `[]` for a facet where nothing is checked. A slug that is not a value matches no breed. `countries` includes the countries below each one unless `includeDescendantCountries` is false; `roles` always includes the roles below each one. `sizes` filters by `size`, not by `kennelClubSize`.

```graphql
query {
  breeds(filter: { kennelClubGroup: { kennelClub: "fci", slug: "group-5-spitz-and-primitive-types" } }, first: 5) {
    totalCount
    nodes { slug name }
  }
}
```

### The breeds of a value

Every attribute value, disease, kennel club and kennel club group has a `breeds` connection with the same paging and ordering arguments as the root `breeds` (`first`, `after`, `last`, `before`, `offset`, `orderBy`), in the language of the root field. For a value it lists the breeds `breedIds` lists; for a kennel club, the breeds it recognizes at any status; for a group, the breeds in it and in the groups below it. Countries and roles also take `includeDescendants` (true by default).

```graphql
query {
  size(slug: "large") {
    breeds(first: 5, orderBy: { field: UPDATED_AT, direction: DESC }) {
      nodes { name updatedAt }
    }
  }
}
```

---

## Attributes

Each attribute kind has a list and a lookup by slug:

| Kind | Type | List | Lookup | Breed field |
|---|---|---|---|---|
| Sizes | `Size` | `sizes` | `size` | `size`, `kennelClubSize` |
| Breed types | `BreedType` | `breedTypes` | `breedType` | `breedType` |
| Statuses | `Status` | `statuses` | `status` | `status` |
| Roles | `Role` | `roles` | `role` | `roles` |
| Coat types | `CoatType` | `coatTypes` | `coatType` | `coatType` |
| Body shapes | `BodyShape` | `bodyShapes` | `bodyShape` | `bodyShape` |
| Head shapes | `HeadShape` | `headShapes` | `headShape` | `headShape` |
| Leg lengths | `LegLength` | `legLengths` | `legLength` | `legLength` |
| Countries | `Country` | `countries` | `country` | `country` |
| Colors | `Color` | `colors` | `color` | `colors` |
| Patterns | `Pattern` | `patterns` | `pattern` | `patterns` |
| Eye colors | `EyeColor` | `eyeColors` | `eyeColor` | `eyeColors` |
| Ear types | `EarType` | `earTypes` | `earType` | `earTypes` |
| Tail types | `TailType` | `tailTypes` | `tailType` | `tailTypes` |

Every type implements the `Attribute` interface: `id`, `slug`, `name`, `description`, `position` (the place in the data file, from 0; a list comes in this order), `breedIds` and `breedCount` (the breeds with the value; `breedIds` are the breeds' `id`s, in slug order), `breeds`, `translatedLocales`, `isFallback` and `translations(locales:)`. Some kinds add their own fields:

- `Color` and `EyeColor`: `hexCodes`, the colors the name lists as `#rrggbb`, to draw a swatch with (`[]` for a value that stands for no single color, such as `unknown` and `other`).
- `Country`: `isoCode` (the ISO 3166 code: a country code such as `JP`, and it can hold a subdivision code such as `JP-13`, though the data has no subdivisions yet; null for continents, regions and `unknown`) and `kind` (`CONTINENT`, `REGION`, `COUNTRY` or `SUBDIVISION`; null for `unknown`).
- `Country`, `Role`, `Color`, `Pattern` and `CoatType`: `reading` and `indexHeading`, for a Japanese index. Their lists, and `diseases`, take `orderBy: { field: NAME, direction: ASC }` for the alphabetical order of the language asked for, as the breed list orders names (in Japanese, the dictionary order of the readings); `POSITION`, the default, is the order of the data file. A value's `children` always come in position order.

```graphql
query {
  countries(locale: JA, orderBy: { field: NAME }) { slug name reading indexHeading }
}
```

`breedIds` on every list in one request is a good way to filter breeds on the client: the API answers it from memory, and each list's `breedIds` is computed once and shared by every request.

```graphql
query {
  sizes { slug name breedIds }
  colors(locale: JA) { slug name hexCodes breedCount }
}
```

### Trees

Countries and roles form trees: `parent`, `children` (in `position` order) and `ancestors` (from the top of the tree down to the parent). Their `breedIds`, `breedCount` and `breeds` include the breeds of every value below unless you pass `includeDescendants: false`, so a continent lists the breeds of its countries.

```graphql
query {
  country(slug: "asia-continent", locale: JA) {
    name
    kind
    breedCount
    own: breedCount(includeDescendants: false)
    children { slug name kind breedCount }
  }
}
```

### Diseases

`diseases` and `disease(slug:)` return the `Attribute` fields plus `reading`, `indexHeading` and `sources` (`url`, `title`, `publisher`): the sources the language's own text cites, or `[]`.

```graphql
query {
  disease(slug: "hip-dysplasia", locale: JA) {
    name
    reading
    breedCount
    sources { url title publisher }
  }
}
```

---

## Kennel clubs and recognitions

`kennelClubs` lists the clubs in the order of the data file, and `kennelClub(slug:)` finds one. A club has its `abbreviation`, `name`, `translations(locales:)`, `country` (null for an international club such as the FCI), `websiteUrl`, `groups` (its top-level groups), and `breedIds`, `breedCount` and `breeds` (the breeds it recognizes, at any status and filed in a group or not). `kennelClubGroup(kennelClub:, slug:)` finds a group, section or class at any depth.

A group has `name`, `description`, `position` (its place in the club's file, from 0), `kennelClub`, `parent` and `children` (sections and classes), and `breedIds`, `breedCount` and `breeds`, which include the groups below it.

```graphql
query {
  kennelClub(slug: "fci", locale: JA) {
    abbreviation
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

A breed's `recognitions(kennelClubs:)` lists its place in each club, in the clubs' order: the `kennelClub`, the `group` (null when the club files the breed in no group), the `status` and the `standardNumber`. Pass club slugs to return only those clubs.

- `status` is `RECOGNIZED`, `PROVISIONAL` (such as the FCI's provisional acceptance), `FOUNDATION_STOCK` (the AKC's Foundation Stock Service) or `MISCELLANEOUS` (the AKC's Miscellaneous Class). The AKC files those two as groups as well.
- `standardNumber` is the number of the breed standard, such as the FCI's `"257"` or `"097a"`. Several breeds can share one standard, so it is not unique.

```graphql
query {
  breed(slug: "shiba-inu") {
    recognitions(kennelClubs: ["fci", "akc"]) {
      kennelClub { abbreviation }
      group { name parent { name } }
      status
      standardNumber
    }
  }
}
```

---

## Images

`images` lists a breed's pictures, side view first; `image(view:)` returns one view (`SIDE` by default), or null when the breed has no picture from that side (a few breeds have a front view only). Each picture has its `view`, `url`, `width` and `height` in pixels, `contentType` and an `alt` text in the language asked for, made from the breed's name and the view. A picture's `url` holds a hash of its bytes (`https://images.iiinu.io/breeds/akita/side.<hash>.png`): when a picture is replaced, its URL changes, and the file at a URL never does, so you can cache it for as long as you like. Take the URL from the API rather than building it from the slug.

```graphql
query {
  breed(slug: "akita", locale: JA) {
    image { url width height alt }
    images { view url }
  }
}
```

---

## Release information and caching

`meta { dataVersion releasedAt }` says which data the API answers from. `dataVersion` is a hash of the data: it changes whenever any value changes, and stays the same across releases that change only code, so a client that caches answers can keep them until it changes. `releasedAt` is when that data was built, which on the public API is when the release that deployed it ran. Neither is ever null.

```graphql
query {
  meta { dataVersion releasedAt }
}
```

The server caches successful results of POST and GET queries until the data or the code changes, and marks an answer from the cache with `X-Cache: HIT`. Other URL parameters, such as a cache buster, don't change the cache key. The `Accept` header does, because it decides whether the response is `application/json` or `application/graphql-response+json`. Responses with `errors` are not cached, and neither are results over 8 MB.

---

## Errors

| Situation | Result |
|---|---|
| A slug, or an id, that names nothing | The field is null; no error |
| A malformed document, an unknown field, a value outside an enum (such as a `Locale` the API does not have) | A validation error, code `GRAPHQL_VALIDATION_FAILED` |
| `first` with `last`, a page size outside 0 to 2,000, a negative `offset` or one without `first` or with `last`, `after` or `before`, a cursor the API did not make or made for another order or language | An error with code `BAD_USER_INPUT`, with a message saying what to change |
| A document over a [limit](#limits) | An error with code `OPERATION_TOO_LARGE`, before anything runs (over the token limit, a syntax error) |
| A server-side failure, such as data that could not be loaded | An error with the message `Unexpected error.`, never empty data presented as complete |
| A path other than `/`, `/health` and `/graphql` | HTTP 404, `{ "error": "Not Found" }` |
| A request body over 64 KiB | HTTP 413, `{ "error": "Payload Too Large" }` |

GraphQL errors come back with HTTP 200 by default, and with 400 when the request sends `Accept: application/graphql-response+json`.

```json
{
  "errors": [
    {
      "message": "`first` must be from 0 to 2000, not 5000.",
      "path": ["breeds"],
      "extensions": { "code": "BAD_USER_INPUT" }
    }
  ],
  "data": null
}
```

---

## Limits

The API has no rate limit and no key; Cloudflare serves and caches it. Instead, every document is checked before it runs:

| Limit | Value | How it is counted |
|---|---|---|
| Request body | 64 KiB | Bytes; larger requests get HTTP 413 |
| Depth | 7 | Levels of nested fields; root fields are level 0 |
| Tokens | 2,000 | Lexical tokens in the whole document |
| Fields | 500 | Field selections, counting a fragment's fields once per spread (and once if nothing spreads it) |
| Aliases | 20 | Aliased fields, counted the same way |
| Repeated fields | 20 | Fields with the same response name in one selection set, including those its fragments add and those merged from same-named parent fields |
| Response names | 64 characters | The longest alias, or field name where a field has no alias |
| Schema introspection | 1 | `__schema` fields, counting a fragment's once per spread |
| Cost | 300,000 | Estimated before the document runs; see below |
| Response size | about 10 MB | Counted while the document runs; see below |
| Execution time | 5 seconds | Counted from when the data is loaded: fields that would start after it fail. On Cloudflare Workers the clock moves on only while a request waits, so there the cost limit and the platform's CPU limit bound computation |

The server also rejects a fragment that spreads itself and a document that defines two fragments with the same name.

**Cost** estimates how many values the response can hold, in the common way (as graphql-query-complexity's simple estimator, GitHub's node limit and the `@listSize` of the GraphQL cost directives do): every field costs one for each object it is selected on, and a list holds as many objects as the data can give it. The sizes it counts with are upper bounds of the data, which the tests check against it: about 1,300 breeds; for each attribute kind, the diseases and the kennel clubs, how many values the list holds, the most breeds one value has, and the breeds of all its values added up; and for each list field of a breed, the most values one breed has.

- A `breeds` connection holds its page size (`first` or `last`, or 100 when neither is given), and no more than the breeds it can return: every breed at the root, one value's breeds inside a value. `offset` does not change it. Each connection also costs 10 for each object it is selected on, even with `first: 0`, for the work of finding and counting its breeds.
- A list of values holds the values of its kind, and inside a breed, the most a breed has.
- Where the objects of a level are each different, as the values of a root list or the breeds of the root page are, a list below them holds no more than the data has in all: the breeds of every color together are the links between breeds and colors, about 3,700, not 156 colors times 598 breeds. Where they repeat, as the colors of a page of breeds do, each counts again.
- A page size passed as a variable counts with its value.

**Response size**: values differ in weight (a breed's history is a few hundred characters, its slug a few), so the server also counts the bytes of the response as it builds it, `__typename` and the response names included. A document whose response would pass about 10 MB stops, and the response is one error with the code `OPERATION_TOO_LARGE`. Ask for smaller pages, or fewer texts. A document still running 5 seconds after the data was loaded stops the same way, with `timeLimitMs` in the error's extensions; the documents below run in well under a second.

For scale, on the data today:

| Document | Cost | Response |
|---|---|---|
| One breed with every field, in every language | about 1,700 | 28 KB |
| Every breed on one page (`first: 2000`) with a dozen fields | about 27,000 | 0.5 MB |
| A sitemap: every breed with when it changed in each language | about 17,000 | 0.3 MB |
| Every attribute list with `breedIds`, the diseases, and the kennel clubs with their groups | about 65,000 | 1.1 MB |
| A club's page with every breed of each group and section | about 30,000 | 0.2 MB |
| Every breed with the slug of each of its values and its other names | about 92,000 | 1.4 MB |
| A page of 100 breeds with every field | about 160,000 | 1.9 MB |
| Every breed with every field | about 550,000: rejected; page by 100 instead | |
| Every breed with the `breedIds` of each of its values | about 12,000,000: rejected; ask for the values' `breedIds` once, from the attribute lists | |
| Every breed of every color with its texts in two languages | about 120,000: stopped at 10 MB; ask one color's breeds at a time | |

Every example in this guide fits within the limits, and so does the full introspection query.

---

## Changes to the contract

Changes to the schema are listed in the [CHANGELOG](../CHANGELOG.md). Breaking changes are marked as such and come with a migration note, as [migrating-to-v2.md](./migrating-to-v2.md) does for this release.
