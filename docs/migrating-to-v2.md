# Migrating to v2

Version 2 replaces the GraphQL contract. The data is the same: every breed, attribute value, disease, kennel club and group keeps its slug. What changes is how you ask for it. This guide maps the previous contract to the new one; the [API guide](./api.md) explains the new one in full.

Old queries are shown in `text` blocks, because they no longer validate.

## The short version

| Before | Now |
|---|---|
| `locale: "ja"` (a string) | `locale: JA` (the `Locale` enum), on root fields only |
| Numeric `id`, `breed(id: "42")` | Opaque `id`, `node(id:)`; look up by `slug` |
| `nameEn`, `nameJa`, `kana` and the other deprecated fields | The field with `locale`, `translations(locales:)`, `reading` |
| `breeds(filter: "shiba", sort: "desc")`, a plain list | `breeds(search:, filter:, orderBy:, first:, after:)`, a connection |
| `breedsDiscoveryIndex` | The attribute lists with `breedIds`, and `breeds` |
| `americanKennelClubs`, `breed { americanKennelClub }` and the other per-club types | `kennelClubs`, `kennelClub(slug:)`, `breed { recognitions }` |
| `Body`, `Coat`, `Ear`, `Eye`, `Head`, `Leg`, `Tail` | `BodyShape`, `CoatType`, `EarType`, `EyeColor`, `HeadShape`, `LegLength`, `TailType` |
| `breed { media }` | `breed { images }`, `breed { image(view:) }` |
| `""` for a missing text | null |

## Languages

`locale` takes the `Locale` enum instead of a string: `EN` or `JA`. A value outside it is a validation error. It used to be a runtime error on the field that got it.

Only root fields take `locale`. A nested field follows its root field, as before when it was left out, so drop `locale` from nested fields such as `breeds(locale:)` on an attribute and `country(locale:)` on a kennel club.

`Locale` was the object type `locales` returned. It is now the enum the `locale` arguments take, and `locales` returns `LocaleInfo`: `locales { code tag name }` is `locales { code tag endonym }`. `code` is a `Locale` value (`JA`), and `tag` is the BCP 47 tag (`ja`). A fragment `on Locale` becomes `on LocaleInfo`.

The deprecated per-language fields are gone: `nameEn`, `nameJa`, `descriptionEn`, `descriptionJa`, the breed's `historyEn`, `featuresJa` and the rest, an alias's and an image's per-language fields, and `kana`. Ask for the field in the language you want with `locale`, use `translations(locales:)` for several at once, and use `reading` for `kana`.

`translations(locales:)` takes `[Locale!]`. Each entry now has `isFallback`, true when the row has no text in that language and the English text stands in. Rows have `isFallback` and `translatedLocales` themselves too.

A text that is missing is null instead of `""`.

```text
# Before
breed(slug: "shiba-inu") { nameEn nameJa kana }
```

```graphql
query {
  breed(slug: "shiba-inu", locale: JA) {
    name
    reading
    translations(locales: [EN]) { name }
  }
}
```

## Ids

`id` was a number in a string, unique within one type. It is now an opaque string, unique across all types, and stable across data releases unless the slug changes. The `id` argument of the lookups is gone: look up by `slug`, which every lookup now requires, or pass an id to `node(id:)`. If you stored numeric ids, map them to slugs once with the previous API before you switch.

`breedIds` returns these ids instead of numbers. To match them to breeds, ask for the breeds' `id`.

## The breed list

`breeds` returned every breed as a list. It is now a [Relay connection](https://relay.dev/graphql/connections.htm) that returns 100 breeds unless you pass `first` or `last` (up to 2,000):

| Before | Now |
|---|---|
| `breeds(locale:)` returns `[Breed!]!` | `breeds(locale:) { nodes { … } totalCount pageInfo { … } }` |
| `filter: String` (a search over the names and descriptions) | `search: String` (every name, reading and other name of the breed in any language, whatever `locale` asks for; descriptions are no longer searched) |
| — | `filter: BreedFilter`: slugs per attribute kind, diseases, clubs and a club's group |
| `sort: "asc"` / `"desc"` | `orderBy: { field: NAME, direction: DESC }`; also `UPDATED_AT`, `HEIGHT` and `WEIGHT` |
| `sortOrder` on each breed | The order of the list itself |

```text
# Before
breeds(locale: "ja", filter: "しば", sort: "asc") { slug name }
```

```graphql
query {
  breeds(locale: JA, search: "しば", first: 2000) {
    totalCount
    nodes { slug name }
  }
}
```

To list every breed in one request, pass `first: 2000`. To page, pass `pageInfo.endCursor` as `after`; to jump to a numbered page, pass `offset` with `first` (see [Page numbers](./api.md#page-numbers)).

## The discovery index

`breedsDiscoveryIndex` returned the breeds, every attribute value with its `breedIds`, and every club's groups with theirs. Ask for the same in one query:

```graphql
query {
  breeds(first: 2000, locale: JA) { nodes { id slug name } }
  sizes(locale: JA) { slug name breedIds }
  countries(locale: JA) { slug name breedIds(includeDescendants: false) }
  kennelClubs(locale: JA) {
    slug
    groups { slug name breedIds children { slug name breedIds } }
  }
}
```

Add the other attribute lists you need. A filter by search moves to `breeds(search:)`; the lists of values don't change with it.

## Attributes

| Before | Now | On `Breed`, before | On `Breed`, now |
|---|---|---|---|
| `Body`, `bodies`, `body` | `BodyShape`, `bodyShapes`, `bodyShape` | `body` | `bodyShape` |
| `Coat`, `coats`, `coat` | `CoatType`, `coatTypes`, `coatType` | `coat` | `coatType` |
| `Ear`, `ears`, `ear` | `EarType`, `earTypes`, `earType` | `ears` (a connection) | `earTypes` (a list) |
| `Eye`, `eyes`, `eye` | `EyeColor`, `eyeColors`, `eyeColor` | `eyes` (a connection) | `eyeColors` (a list) |
| `Head`, `heads`, `head` | `HeadShape`, `headShapes`, `headShape` | `head` | `headShape` |
| `Leg`, `legs`, `leg` | `LegLength`, `legLengths`, `legLength` | `leg` | `legLength` |
| `Tail`, `tails`, `tail` | `TailType`, `tailTypes`, `tailType` | `tails` (a connection) | `tailTypes` (a list) |
| `Role` | `Role` | `role` (one value) | `roles` (a list) |
| `Color`, `Pattern` | unchanged | `colors`, `patterns` (connections) | `colors`, `patterns` (lists) |
| `Size`, `BreedType`, `Status`, `Country`, `Disease` | unchanged | unchanged | unchanged |

Every attribute type implements `Attribute` instead of `Localized`. Other changes:

- `sortOrder` is gone. A list comes in `position` order, the order of the data file. For the order of the names, which in Japanese is the dictionary order of the readings, ask the list for it: `countries(locale: JA, orderBy: { field: NAME })`. The lists of the kinds with readings (`countries`, `roles`, `colors`, `patterns`, `coatTypes`) and `diseases` take `orderBy`. Don't sort by `reading` on the client: a plain sort of katakana does not read the long vowel mark or ignore the middle dot as the API's order does.
- `parentId` is gone. Use `parent { slug }`, `children` and `ancestors`.
- `breedIds(includeDescendants:)` on countries and roles now defaults to true: a continent lists the breeds of its countries. Pass `false` for the old behaviour. `breedCount` and `breeds` follow the same rule.
- `breeds(locale:)` on a value is `breeds(first:, after:, orderBy:)` and follows its root field's language. Like the root list, it is a connection that returns 100 breeds unless you pass `first` (up to 2,000): `breeds { nodes { slug } }` on a value with more breeds than that returns the first 100 only. The same holds for `breeds` on a disease, a kennel club and a group.
- `Color.hexCode` is gone. Use `hexCodes[0]`.
- `Country.isoCode` can hold a subdivision code such as `GB-SCT` (the data has none yet), and `Country.kind` says whether a place is a continent, a region, a country or a subdivision.
- A disease's `sourceUrl`, `sourceTitle` and `sourceSiteName` are `sources { url title publisher }`, a list, and only that language's own sources: `[]` instead of the English ones.

```text
# Before
breed(slug: "shiba-inu", locale: "ja") {
  body { name }
  eyes { edges { node { name } } }
  role { name }
}
```

```graphql
query {
  breed(slug: "shiba-inu", locale: JA) {
    bodyShape { name }
    eyeColors { name }
    roles { name }
  }
}
```

## Kennel clubs

Each club had its own types, queries and field on `Breed`: `americanKennelClub` and `americanKennelClubs`, `federationCynologiqueInternationale` and `federationCynologiqueInternationales`, and so on for the AKC, ANKC, CKC, FCI, JKC, NZKC, The Kennel Club and the UKC. `kennelClubList` listed the clubs. One set of types replaces them:

| Before | Now |
|---|---|
| `kennelClubList` | `kennelClubs` |
| `kennelClub(slug:)` | `kennelClub(slug:)`, with `groups`, `websiteUrl`, `breeds` |
| `americanKennelClubs` and the other per-club lists | `kennelClub(slug: "akc") { groups { … } }` |
| `americanKennelClub(slug:)` and the other per-club lookups | `kennelClubGroup(kennelClub: "akc", slug:)`, or `node(id:)` |
| `FederationCynologiqueInternationale.parentId` | `KennelClubGroup.parent`, `children` |
| `KennelClub.description` | gone: the data holds no description of a club |
| `KennelClub.translations { locale name description reading }` | `KennelClub.translations { locale isFallback name }` |
| `KennelClub.nameEn`, `nameJa`, `descriptionEn`, `descriptionJa` | `name` with `locale`, or `translations` |
| `breed { americanKennelClub { name } }` | `breed { recognitions(kennelClubs: ["akc"]) { group { name } status } }` |

Each per-club list was flat, every group, section and class at one level, with `parentId` pointing up. A club's `groups` now holds only its top-level groups, and each group lists the ones below it in `children`: walk the tree, or find one group at any depth with `kennelClubGroup(kennelClub: "fci", slug: "section-5-asian-spitz-and-related-breeds")`. A group's `breedIds`, `breedCount` and `breeds` include the breeds of the groups below it.

The club slugs are `akc`, `ankc`, `ckc`, `fci`, `jkc`, `nzkc`, `kc` and `ukc`, as before, and the groups keep their slugs. A recognition also has a `status` (recognized, provisional, foundation stock, miscellaneous) and the `standardNumber`.

```graphql
query {
  breed(slug: "akita") {
    recognitions(kennelClubs: ["fci", "akc"]) {
      kennelClub { slug }
      group { slug name }
      status
      standardNumber
    }
  }
}
```

## Breeds

| Before | Now |
|---|---|
| `aliases { name }` | `alternativeNames { name locale }`; each language has its own names |
| `media { url type order alt }` | `images { view url width height contentType alt }`; `image(view: SIDE)` for one |
| `minHeight`, `maxHeight` | `heightCm { min max }` |
| `minWeight`, `maxWeight` | `weightKg { min max }` |
| `lifeExpectancy` | `lifeExpectancyYears` |
| `isHumanReviewed: Boolean` | `isHumanReviewed: Boolean!`, of the texts in the language asked for |
| `updatedAt: String` | `updatedAt: Date`, the day the breed changed in the language asked for |
| `locale` | gone; the language is the one you asked for |
| `sortOrder` | gone; see [the breed list](#the-breed-list) |
| `translations { … }` of type `[BreedTranslation!]!` | the same, with `isFallback`, `indexHeading`, `isHumanReviewed` and `updatedAt` |

`indexHeading`, `kennelClubSize`, `country`, `size`, `breedType`, `status`, `diseases` and the texts (`description`, `history`, `features`, `traits`, `health`, `notes`, `origin`) keep their names. `diseases` is a list instead of a connection.

## Errors and limits

- A `first` or `last` outside 0 to 2,000, `first` with `last`, an `offset` that is negative or not with `first` alone, or a cursor the API did not make is an error with the code `BAD_USER_INPUT`.
- Documents are also limited by an estimated cost of 300,000, next to the depth, token, field and alias limits, and by a response of about 10 MB. A page of breeds that asks for the breeds of each breed's values is rejected before it runs; ask for the values' `breedIds` once instead. The old lists returned every breed with every text in one response; page through them instead (100 breeds with every field is about 2 MB). See [Limits](./api.md#limits).
