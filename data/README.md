# Data

This folder holds the API's data as YAML: every breed, the attribute values that describe breeds (sizes, colors, countries …), the diseases and the kennel clubs, in English and Japanese. `pnpm lint:data` checks every file, and `pnpm lint` runs it too.

This folder is the only source of the API's data: there is no database. A release builds it into one dataset and deploys it with the Worker, so a change here is live once it is merged and released ([how a change reaches the API](../CONTRIBUTING.md#how-a-change-reaches-the-api)).

## Folders

```
data/
├── breeds/<slug>/
│   ├── breed.yaml              # values that do not depend on the language
│   ├── en.yaml                 # names and texts in English (required)
│   ├── ja.yaml                 # names and texts in Japanese
│   └── images/                 # side.png and front.png, when the breed has them (nothing else)
├── attributes/<kind>/          # sizes, breed-types, statuses, roles, coat-types, body-shapes,
│   │                           # head-shapes, leg-lengths, countries, colors, patterns,
│   │                           # eye-colors, ear-types, tail-types
│   ├── values.yaml             # the values in order
│   ├── en.yaml                 # each value's name, by slug
│   └── ja.yaml
├── diseases/
│   ├── values.yaml             # the diseases in order, grouped by comment headings
│   ├── en.yaml
│   └── ja.yaml
├── kennel-clubs/
│   ├── values.yaml             # the clubs in order
│   └── <club>/                 # akc, ankc, ckc, fci, jkc, nzkc, kc, ukc
│       ├── club.yaml           # slug, abbreviation, country
│       ├── groups.yaml         # the club's groups in order
│       ├── en.yaml             # the club's name and its groups' names
│       └── ja.yaml
├── locales/<tag>.yaml          # words the API puts together for a language
└── schemas/                    # JSON Schemas for editors (generated, do not edit)
```

A language file is named after its BCP 47 tag (`en.yaml`, `ja.yaml`). The languages are listed in [`shared/registry/locales.ts`](../shared/registry/locales.ts), and the attribute kinds and the breed fields that point at them in [`shared/registry/attributes.ts`](../shared/registry/attributes.ts). The shape of every file is defined once, in [`shared/data/schema.ts`](../shared/data/schema.ts).

The order of a list in a `values.yaml` file is the order of the values (their position). Slugs are lowercase ASCII letters and digits joined by single hyphens, and each one is unique within its file.

## Files

### `breeds/<slug>/breed.yaml`

The folder name and `slug` must match.

```yaml
slug: shiba-inu
heightCm: { min: 35, max: 41 }
weightKg: { min: 7, max: 11 }
lifeExpectancyYears: 13.5
size: small
kennelClubSize: small
breedType: purebred
status: existent
coatType: double
bodyShape: square
headShape: dolichocephalic
legLength: moderate
country: japan
roles:
  - hunt
colors:
  - red
  - black
patterns:
  - solid
eyeColors:
  - brown
earTypes:
  - prick
tailTypes:
  - curl
diseases:
  - patellar-luxation
recognitions:
  - kennelClub: akc
    group: non-sporting-group
    status: recognized
  - kennelClub: fci
    group: section-5-asian-spitz-and-related-breeds
    status: recognized
    standardNumber: "257"
updatedAt: "2026-12-22"
```

- Keep the keys in this order.
- A field that holds one slug (`size`, `country` …) is left out when it is not recorded. A field that holds a list (`colors`, `diseases`, `recognitions` …) may be left out, which reads as `[]`: so a list field added to the registry needs no edit of every breed. The files in this folder write every list, as `[]` when it is empty; either is fine.
- `heightCm` and `weightKg` are left out when neither end is known; when only one end is known, write only that one.
- `size` comes from the weight, so that every breed is sized on one scale: take the midpoint of `weightKg` (or the one end that is known) and pick `toy` under 4 kg, `small` under 10 kg, `medium` under 25 kg, `large` under 45 kg, and `giant` from 45 kg. When no weight is recorded, use the size the American Kennel Club (`akc`) gives the breed, then the Royal Kennel Club's (`kc`).
- `kennelClubSize` is the size the American Kennel Club gives the breed (the Royal Kennel Club's when the AKC does not list it). It may differ from `size`, and it is left out when neither club lists the breed.
- `unknown` is a value, meaning "looked into, not known". It is different from leaving the key out, which means "not recorded".
- Every slug must exist: attribute slugs in `attributes/<kind>/values.yaml`, diseases in `diseases/values.yaml`, a recognition's `group` in that club's `groups.yaml`.
- `recognitions` follow the order of `kennel-clubs/values.yaml`, one per club. `status` is `recognized`, `provisional`, `foundation-stock` or `miscellaneous`. `standardNumber` is the club's standard number (FCI) and is always written in double quotes, so `"015"` keeps its zero; `lint:data` reports one that is not.
- `formerSlugs` (optional, after `slug`) lists slugs the breed had before, so that links to them still find it. A former slug is never the slug of a breed, and only one breed may list it.
- `images/` holds only `side.png` and `front.png`, as PNG files. The API reads each picture's width and height from the file. To add or replace a picture, add or replace the file under the same name: the release uploads it, and its URL holds a hash of the file's bytes, so a replaced picture gets a new URL.
- `updatedAt` is the day the breed's data last changed, written in double quotes as `"YYYY-MM-DD"` (here and in the language files).

### `breeds/<slug>/<tag>.yaml`

```yaml
name: 柴犬
reading: シバイヌ
alternativeNames:
  - しばけん
  - ジャパニーズ・シバ・イヌ
description: |-
  柴犬は日本原産の小型犬種です。…
history: |-
  …
features: |-
  …
traits: |-
  …
health: |-
  …
notes: |-
  …
origin: |-
  …
isHumanReviewed: true
updatedAt: "2026-12-22"
```

- `reading` is written only in languages that sort by a reading (Japanese, in katakana). The English file has none.
- `alternativeNames` lists each name once; left out, or `[]`, it means there are none.
- The seven texts (`description`, `history`, `features`, `traits`, `health`, `notes`, `origin`) are literal blocks that start with `|-`, with no space or line break at either end. A text that is not known is left out.
- `isHumanReviewed: true` means a person has checked this language's text against reliable sources. Rewriting a text clears the mark, with two exceptions that keep it: a correction of an error checked against a cited source, and a fix of a typo that leaves the meaning unchanged. `updatedAt` is the day this language's text last changed. Each language file carries its own.

### `attributes/<kind>/values.yaml` and `<tag>.yaml`

```yaml
# values.yaml
- slug: unknown
- slug: black
  hexCodes: ["#1f1c1b"]
```

```yaml
# ja.yaml
black:
  name: ブラック
  reading: ブラック
  description: |-
    …
```

- Roles and countries form trees: a value may name its `parent`, another slug in the same file.
- Countries carry `isoCode` (ISO 3166-1, such as `JP`; a subdivision uses its ISO 3166-2 code, such as `CN-XZ`) and `countryKind` (`continent`, `region`, `country` or `subdivision`). Colors and eye colors carry `hexCodes`, left out when the name stands for no single color.
- The English file lists every slug of `values.yaml` and no other; keep the order of `values.yaml`.
- `reading` exists for roles, coat types, countries, colors and patterns, in Japanese. `description` is left out when there is none.

### `diseases/values.yaml` and `<tag>.yaml`

```yaml
# ja.yaml
hip-dysplasia:
  name: 股関節形成不全
  reading: コカンセツケイセイフゼン
  description: |-
    …
  source:
    url: https://uchihap-vetnote.ipet-ins.com/dog/diseases/hip-dysplasia
    title: 股関節形成不全
    publisher: うちの子おうちの医療事典
```

`source` cites a page in that language, with all three of `url`, `title` and `publisher`. It is the one item another language may lack when English has it.

### `kennel-clubs/`

```yaml
# kennel-clubs/fci/club.yaml
slug: fci
abbreviation: FCI
```

```yaml
# kennel-clubs/fci/groups.yaml
- slug: group-5-spitz-and-primitive-types
- slug: section-5-asian-spitz-and-related-breeds
  parent: group-5-spitz-and-primitive-types
```

```yaml
# kennel-clubs/fci/en.yaml
name: Fédération Cynologique Internationale
groups:
  group-5-spitz-and-primitive-types:
    name: Group 5 - Spitz and primitive types
```

`club.yaml` may also hold `country` (a slug from `attributes/countries/values.yaml`) and `websiteUrl` (`https://…`). No two clubs share an abbreviation, whatever its case.

### `locales/<tag>.yaml`

```yaml
endonym: English
imageViews:
  side: side view
  front: front view
imageAlt: "{name}, {view}"
```

`endonym` is the language's name in itself (`日本語` in `ja.yaml`). An image's alt text is `imageAlt` with `{name}` (the breed's name) and `{view}` (one of `imageViews`) filled in.

## Rules

- **Texts are literal blocks.** Write every long text as `|-` followed by the text on the next lines, indented. In a plain one-line value, ` #` starts a comment and the rest of the line is silently dropped; in a block it is just text.
- **No comment after a value.** A comment goes on a line of its own. `size: small # check` is reported.
- **A language file is complete or absent.** Every item the English file has must be in each other language's file (except a disease's `source`). A half-translated file would show some texts in the language and fall back to English for the rest, so translate everything or leave the file out. `en.yaml` is always required.
- **Names are one line.** Names, readings, alternative names, source titles and publishers have no line breaks and no spaces at either end.
- **Nothing that YAML can read two ways.** No anchors or aliases (`&`, `*`), no tags (`!!str`), no duplicate keys, one document per file, no byte order mark. Dates are real calendar dates.
- Files use LF line endings. `pnpm format` (Biome) formats them.

## `pnpm lint:data`

```bash
pnpm lint:data              # checks data/
pnpm lint:data path/to/data # checks another copy
```

Each problem is one line, `file:line:column message`, pointing at the key it is about, and the command exits with 1 when there is any:

```
data/attributes/countries/values.yaml:587:12 Value may be parsed as either !!str or !!bool; put the value in quotes so every YAML reader sees the same value
data/breeds/akita/breed.yaml:5:13 write a comment on its own line, not after a value on the same line
data/breeds/akita/ja.yaml:1:1 missing 'history', which en.yaml has; a language file has every item or does not exist
data/breeds/shiba-inu/breed.yaml:18:5 colors.1: unknown color 'creme'; see data/attributes/colors/values.yaml
lint:data: 4 problem(s) in data/.
```

All problems are listed in one run; the first one does not stop the check. A problem about a missing key points at the nearest key that is written.

## Editor support

`pnpm data:schemas` writes a JSON Schema for every kind of file to `data/schemas/`, with the slugs that exist listed for completion. CI fails when the committed schemas are out of date, so run it after you change `shared/data/schema.ts` or add or remove a slug.

With the [YAML extension for VS Code](https://marketplace.visualstudio.com/items?itemName=redhat.vscode-yaml), map the files to their schemas in `.vscode/settings.json`:

```json
{
  "yaml.schemas": {
    "data/schemas/breed.schema.json": "data/breeds/*/breed.yaml",
    "data/schemas/breed-en.schema.json": "data/breeds/*/en.yaml",
    "data/schemas/breed-ja.schema.json": "data/breeds/*/ja.yaml",
    "data/schemas/attribute-colors-values.schema.json": "data/attributes/colors/values.yaml",
    "data/schemas/attribute-colors-ja.schema.json": "data/attributes/colors/ja.yaml",
    "data/schemas/disease-values.schema.json": "data/diseases/values.yaml",
    "data/schemas/disease-ja.schema.json": "data/diseases/ja.yaml",
    "data/schemas/kennel-club-values.schema.json": "data/kennel-clubs/values.yaml",
    "data/schemas/kennel-club.schema.json": "data/kennel-clubs/*/club.yaml",
    "data/schemas/kennel-club-groups.schema.json": "data/kennel-clubs/*/groups.yaml",
    "data/schemas/kennel-club-locale.schema.json": ["data/kennel-clubs/*/en.yaml", "data/kennel-clubs/*/ja.yaml"],
    "data/schemas/locale-words.schema.json": "data/locales/*.yaml"
  }
}
```

The other attribute kinds follow the same names: `attribute-<kind>-values.schema.json` and `attribute-<kind>-<tag>.schema.json`. A schema cannot check everything `lint:data` checks (that a group belongs to the recognition's club, that translations are complete), so run `pnpm lint:data` before you commit.

## Writing the files with a program

The files are YAML 1.2, but many tools still read YAML 1.1, where `NO`, `yes`, `on` and `off` are booleans and `2026-12-22` is a date. Values like these must be quoted, and `lint:data` reports any that are not. If you write the files from code:

- **JavaScript or TypeScript**: use [`yaml`](https://eemeli.org/yaml/) (already a dependency), with `version: "1.2"` and `compat: "yaml-1.1"` so values that YAML 1.1 reads differently are quoted, and set each long text's scalar type to `BLOCK_LITERAL`.
- **Python**: use [`ruamel.yaml`](https://yaml.dev/doc/ruamel.yaml/), which reads and writes YAML 1.2, keeps comments and key order, and can write literal blocks (`LiteralScalarString`). PyYAML reads YAML 1.1 and drops comments, so it changes values such as `NO` and loses the disease headings.

Run `pnpm format` and `pnpm lint:data` after a program has written files.
