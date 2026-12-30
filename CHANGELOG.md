# Changelog

All notable changes to this project will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) and adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> **Note:** This changelog will be maintained from the first public release onwards.

---

<!-- Add entries below this line after the first public release -->

## [Unreleased]

## [2.0.0] - 2026-12-30

**A breaking release.** The GraphQL contract is replaced by a new one, and every client has to change its queries. [docs/migrating-to-v2.md](./docs/migrating-to-v2.md) maps each old type, query and field to the new one. Slugs do not change: every breed, attribute value, disease, kennel club and group keeps its slug. Until this release is deployed, `api.iiinu.io` serves the previous contract.

### Added

- `node(id:)` and opaque global ids made from the type and the slug, so they stay the same across data releases unless the slug changes. A breed's former slug still finds it, by `breed(slug:)` and by `node(id:)`.
- `locales { code tag endonym }`: the languages the data is written in.
- `meta { dataVersion releasedAt }`: a hash of the data the API answers from and when it was built, so a client can tell when cached answers are stale. Neither is null.
- The `Locale` enum (`EN`, `JA`) for every `locale` argument, and the `Date`, `DateTime`, `URL` and `HexColorCode` scalars.
- `isFallback` and `translatedLocales` on breeds, attribute values, diseases, kennel clubs and groups, and `isFallback` on each entry of `translations(locales:)`.
- One type per attribute kind behind the `Attribute` interface, each with a list and a lookup by slug: `position`, `breedIds`, `breedCount`, `breeds` and `translations(locales:)`. Countries and roles have `parent`, `children` and `ancestors`; countries have `kind`.
- `breeds(search:, filter:, orderBy:, first:, after:, last:, before:)` as a Relay connection with `nodes`, `edges`, `pageInfo` and `totalCount`: pages of up to 2,000 breeds, cursors that keep their place across data releases, a search over every name, reading and other name of a breed in any language (so `しば` finds the Shiba Inu on English results and `german shepherd` the ジャーマン・シェパード・ドッグ on Japanese ones) that folds kana, width, accents and case, a typed `BreedFilter` and an order by name, by update date, or by height or weight (`HEIGHT`, `WEIGHT`: by the range's min, or its max when only that is known, ties by name, breeds of unknown size last in both directions). `offset` with `first` jumps to a numbered page and works with `totalCount`; the cursors of an offset page go on from it. Every attribute value, disease, kennel club and group has a `breeds` connection with the same paging and ordering arguments.
- `kennelClubs`, `kennelClub(slug:)` and `kennelClubGroup(kennelClub:, slug:)`, with `KennelClubGroup` trees, and `breedIds`, `breedCount`, `breeds` and `translations(locales:)` on clubs and groups, and `Breed.recognitions(kennelClubs:)` with the group, a `RecognitionStatus` and the standard number.
- On `Breed`: `alternativeNames(locales:)`, `images` and `image(view:)` with their size, content type and alt text (a picture's `url` holds a hash of its bytes, so it changes when the picture does), `heightCm` and `weightKg` as ranges, `lifeExpectancyYears`, and `isHumanReviewed` and `updatedAt` of the texts in the language asked for.
- `Disease.sources`: the sources each language's own text cites.
- A cost limit of 300,000 next to the depth, token, field and alias limits, so a document that asks for pages of breeds inside pages of breeds, or for the count of breeds of every value of every breed, is rejected before it runs, and a response size limit of about 10 MB, counted while a document runs, `__typename` included. Response names (aliases, or field names) are at most 64 characters long, and a document introspects the schema (`__schema`) at most once. A document still running 5 seconds after the data was loaded stops. Each limit answers with the code `OPERATION_TOO_LARGE`.
- The data as YAML in `data/`, one file per language, with JSON Schemas for editors in `data/schemas/`. `pnpm lint:data` checks every file and reports each problem with its file, line and column.

### Changed

- Every `locale` argument takes a `Locale` value, and a value outside it is a validation error. Nested fields have no `locale` of their own and follow their root field.
- Absent texts are null instead of `""`.
- `breedIds` returns global ids instead of numbers, and `breedIds` of countries and roles includes the values below unless `includeDescendants: false`.
- Six attribute types are renamed to say what they hold: `Body` to `BodyShape`, `Coat` to `CoatType`, `Ear` to `EarType`, `Eye` to `EyeColor`, `Head` to `HeadShape`, `Leg` to `LegLength`, `Tail` to `TailType`. A breed's `role` is `roles`, a list.
- A breed's colors, patterns, eye colors, ear types and tail types are lists instead of connections.
- Each language's order goes by index heading, then by the reading or name letter by letter, as dictionaries order it: accents, case and voicing marks folded, and spaces, punctuation and symbols (middle dots, hyphens, apostrophes, full stops, brackets, equals signs …) ignored. In Japanese the long vowel mark reads as the vowel before it.
- Life expectancy keeps its decimal: 66 breeds hold half a year, such as 13.5.
- The API has no database. The data in `data/` is checked and built into one dataset, which is bundled with the Worker, so a change to the data is a deploy and rolling the Worker back rolls the data back with it. The Node server builds the same dataset when it starts. Every rule the database used to enforce (unique slugs, references that resolve, one kind per field, no loops in parents) is a check in `pnpm lint:data`.

### Removed

- Numeric ids and the `id` argument of the lookups. Use the slug, or `node(id:)`.
- Every deprecated `xxxEn` and `xxxJa` field, and `kana`. Use the field with `locale`, or `translations(locales:)`, and `reading`.
- `sortOrder`. Lists come in `position` order; `breeds`, `diseases` and the lists of the kinds with readings take `orderBy` for the order of the names.
- `breedsDiscoveryIndex`. Ask for the attribute lists with `breedIds` and for `breeds`.
- The per-club types and queries (`americanKennelClubs`, `federationCynologiqueInternationale` and the rest), `kennelClubList` and the per-club fields on `Breed`. Use `kennelClubs`, `kennelClub(slug:)` and `Breed.recognitions`.
- `Breed.media`, `aliases`, `minHeight`, `maxHeight`, `minWeight`, `maxWeight`, `lifeExpectancy` and `locale`, the `parentId` fields, `Color.hexCode`, and the disease's `sourceUrl`, `sourceTitle` and `sourceSiteName`. Their replacements are in the migration guide.
- The TypeScript seed files.
