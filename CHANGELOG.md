# Changelog

All notable changes to this project will be documented in this file.

This project follows [Keep a Changelog](https://keepachangelog.com/en/1.0.0/) and adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

> **Note:** This changelog will be maintained from the first public release onwards.

---

<!-- Add entries below this line after the first public release -->

## [Unreleased]

### Added

- The seed data as YAML in `data/`: breeds, attribute values, diseases and kennel clubs, one file per language, with JSON Schemas for editors in `data/schemas/`. `pnpm lint:data` checks every file and reports each problem with its file, line and column. The breed images moved to `data/breeds/<slug>/images/`.
- `locales` query: the languages the API holds data in, with each one's code, BCP 47 tag and name.
- `translations(locales:)` on `Breed`, `Disease`, every attribute type, every kennel club group type and `KennelClub`: a row's texts in every language, or in the languages named.
- `reading`, `sortOrder` and `indexHeading` on `Breed`, `Disease`, `Country`, `Role`, `Coat`, `Color` and `Pattern`.
- `sourceUrl`, `sourceTitle` and `sourceSiteName` on `Disease`, in the locale.
- `name` on `BreedAlias`, in the locale.

### Changed

- The database is rebuilt from `data/` (`pnpm prisma:seed`): keys are slugs instead of numeric ids, one `Attribute` table holds every attribute kind, the kennel clubs and diseases have tables of their own, every translation is a row per language with `isFallback`, and every reference is a foreign key. The TypeScript seed files are gone. The GraphQL contract over the new tables is being rebuilt; for now the API serves `locales` and `meta`.
- `0001_init.sql` drops tables children first and `0002_seed.sql` inserts tables parents first, so both load where D1 enforces foreign keys, including on a database that already holds data.
- A `locale` the API holds no data in is now an error (`BAD_USER_INPUT`) instead of English. This covers the argument on queries, on nested fields and in `translations(locales:)`.
- `breeds(filter:)` and `breedsDiscoveryIndex(filter:)` match the name, description and reading of the requested language, and the English name. The name and description of the other language no longer match: `breeds(locale: "en", filter: "秋田")` used to find the Akita and now finds nothing.
- An item a language has no text for returns the English text in the locale-aware fields.
- `alt` on `BreedMedia` returns the breed's name in the locale; it returned the English alt text in every locale.
- `breeds` sorts by `sortOrder`, the reading order of the locale.

### Fixed

- `lifeExpectancy` keeps its decimal: 66 breeds whose data holds half a year, such as 13.5, returned the whole number below it.
- `aliases` and `media` of the breeds under an attribute, a disease or a kennel club group no longer fail when the list holds more than 100 breeds, such as `size(slug: "small") { breeds { edges { node { aliases { name } } } } }`.

### Deprecated

- The fields with a language suffix (`nameEn`, `nameJa`, `descriptionEn`, `descriptionJa`, the breed text pairs such as `historyEn` and `historyJa`), `kana`, `altEn` and `altJa`, the disease source pairs (`sourceUrlEn` and the others), and `nameEn` and `nameJa` on `BreedAlias`. Use the locale-aware field, or `translations` for another language. They will be removed in a later release.
