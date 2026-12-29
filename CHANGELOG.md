# Changelog

All notable changes to this project will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) and adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> **Note:** This changelog will be maintained from the first public release onwards.

---

<!-- Add entries below this line after the first public release -->

## [Unreleased]

This branch rebuilds the API (see the README). The entries describe the branch as it stands, not the API that `api.iiinu.io` serves today.

### Added

- The seed data as YAML in `data/`: breeds, attribute values, diseases and kennel clubs, one file per language, with JSON Schemas for editors in `data/schemas/`. `pnpm lint:data` checks every file and reports each problem with its file, line and column. The breed images moved to `data/breeds/<slug>/images/`.
- `locales` query: the languages the API holds data in, with each one's code, BCP 47 tag and name in itself (`endonym`).
- `meta { dataVersion releasedAt }`: the data release the API serves. Both are null in a database no release has loaded.
- `node(id:)` and opaque global ids that encode the type and the slug, so they stay the same across data releases unless the slug changes (a breed's former slug still resolves).
- The `Date`, `DateTime`, `URL` and `HexColorCode` scalars, from graphql-scalars.
- One type per attribute kind, generated from the registry (`Size`, `BreedType`, `Status`, `Role`, `CoatType`, `BodyShape`, `HeadShape`, `LegLength`, `Country`, `Color`, `Pattern`, `EyeColor`, `EarType`, `TailType`), each with a list and a lookup by slug, behind the `Attribute` interface: `position`, `breedIds`, `breedCount`, `translatedLocales`, `isFallback` and `translations(locales:)`. Colors and eye colors have `hexCodes`; countries have `isoCode` and `kind`; countries and roles have `parent`, `children` and `ancestors`, and count the breeds below them unless `includeDescendants: false`.
- `diseases` and `disease(slug:)`, with each language's own `sources`.
- `breed(slug:)`, which also finds a breed by a former slug, and `Breed` with its texts, `alternativeNames(locales:)` (each language's own), one field per attribute field from the registry, `diseases`, `images` and `image(view:)` with their size and alt text, `heightCm` and `weightKg` as ranges, `lifeExpectancyYears`, `isHumanReviewed` of the texts in the language asked for, and `updatedAt`, the later of the day the breed's own values changed and the day those texts changed.
- `kennelClubs` and `kennelClub(slug:)`: `KennelClub` with its country, top-level groups, `translatedLocales` and `isFallback`, `KennelClubGroup` (a tree per club, keyed by club and slug) with `breedIds` and `breedCount` that include the groups below, and `Breed.recognitions(kennelClubs:)` with the group, a `RecognitionStatus` and the standard number. One set of types replaces the per-club types.

- `breeds(search:, filter:, orderBy:, first:, after:, last:, before:)`: breeds a page at a time as a Relay connection with `totalCount`, cursors that survive a data release, a search over the names, readings and other names, a typed `BreedFilter` (one key per attribute kind, diseases, recognizing clubs, a club's group) and an order by name or by update date. Every attribute value, disease, kennel club and group has a `breeds` connection too.

### Changed

- The database is rebuilt from `data/` (`pnpm prisma:seed`): keys are slugs instead of numeric ids, one `Attribute` table holds every attribute kind, the kennel clubs and diseases have tables of their own, every translation is a row per language with `isFallback`, and every reference is a foreign key. The TypeScript seed files are gone.
- Each language's order goes by index heading first, then by the reading or name with accents, case and voicing marks folded, so walking a list in order never returns to a heading.
- `0001_init.sql` drops tables children first and `0002_seed.sql` inserts tables parents first, so both load where D1 enforces foreign keys, including on a database that already holds data.
- Life expectancy keeps its decimal: 66 breeds hold half a year, such as 13.5.

### Removed

- The previous GraphQL contract (breeds, attributes, diseases, kennel clubs and their fields). The new contract over the rebuilt database replaces it, part by part.
