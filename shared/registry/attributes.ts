/**
 * The kinds of attribute that describe a breed (size, color, country …). Adding a kind: one
 * entry in ATTRIBUTE_KINDS, the breed fields that point at it in BREED_FIELDS and a folder
 * `data/attributes/<kind>/`.
 */

/** Values that only some kinds carry, written in `values.yaml` beside the slug. */
export type AttributeColumn = "hexCodes" | "isoCode" | "countryKind";

export type AttributeKind = {
  /** The folder name under `data/attributes/` and the slug of the kind. */
  kind: string;
  /** The GraphQL type name. */
  typeName: string;
  /** Names carry a reading in the languages that have one (see LOCALES). */
  hasReading: boolean;
  /** Values form a tree through `parent`. */
  isTree: boolean;
  columns: readonly AttributeColumn[];
};

export const ATTRIBUTE_KINDS = [
  { kind: "sizes", typeName: "Size", hasReading: false, isTree: false, columns: [] },
  { kind: "breed-types", typeName: "BreedType", hasReading: false, isTree: false, columns: [] },
  { kind: "statuses", typeName: "Status", hasReading: false, isTree: false, columns: [] },
  { kind: "roles", typeName: "Role", hasReading: true, isTree: true, columns: [] },
  { kind: "coat-types", typeName: "CoatType", hasReading: true, isTree: false, columns: [] },
  { kind: "body-shapes", typeName: "BodyShape", hasReading: false, isTree: false, columns: [] },
  { kind: "head-shapes", typeName: "HeadShape", hasReading: false, isTree: false, columns: [] },
  { kind: "leg-lengths", typeName: "LegLength", hasReading: false, isTree: false, columns: [] },
  {
    kind: "countries",
    typeName: "Country",
    hasReading: true,
    isTree: true,
    columns: ["isoCode", "countryKind"],
  },
  { kind: "colors", typeName: "Color", hasReading: true, isTree: false, columns: ["hexCodes"] },
  { kind: "patterns", typeName: "Pattern", hasReading: true, isTree: false, columns: [] },
  {
    kind: "eye-colors",
    typeName: "EyeColor",
    hasReading: false,
    isTree: false,
    columns: ["hexCodes"],
  },
  { kind: "ear-types", typeName: "EarType", hasReading: false, isTree: false, columns: [] },
  { kind: "tail-types", typeName: "TailType", hasReading: false, isTree: false, columns: [] },
] as const satisfies readonly AttributeKind[];

export type AttributeKindName = (typeof ATTRIBUTE_KINDS)[number]["kind"];

export type BreedField = {
  /** The key in `breed.yaml` and the GraphQL field on Breed. */
  field: string;
  kind: AttributeKindName;
  /** `one`: a slug, left out when not recorded. `many`: a list, `[]` when none is recorded. */
  cardinality: "one" | "many";
};

/** In the order the fields appear in `breed.yaml`. */
export const BREED_FIELDS = [
  { field: "size", kind: "sizes", cardinality: "one" },
  // The size the kennel clubs give, next to `size` from the weight.
  { field: "kennelClubSize", kind: "sizes", cardinality: "one" },
  { field: "breedType", kind: "breed-types", cardinality: "one" },
  { field: "status", kind: "statuses", cardinality: "one" },
  { field: "coatType", kind: "coat-types", cardinality: "one" },
  { field: "bodyShape", kind: "body-shapes", cardinality: "one" },
  { field: "headShape", kind: "head-shapes", cardinality: "one" },
  { field: "legLength", kind: "leg-lengths", cardinality: "one" },
  { field: "country", kind: "countries", cardinality: "one" },
  { field: "roles", kind: "roles", cardinality: "many" },
  { field: "colors", kind: "colors", cardinality: "many" },
  { field: "patterns", kind: "patterns", cardinality: "many" },
  { field: "eyeColors", kind: "eye-colors", cardinality: "many" },
  { field: "earTypes", kind: "ear-types", cardinality: "many" },
  { field: "tailTypes", kind: "tail-types", cardinality: "many" },
] as const satisfies readonly BreedField[];

export const attributeKindByName = (name: AttributeKindName): AttributeKind => {
  const kind = ATTRIBUTE_KINDS.find((candidate) => candidate.kind === name);
  if (!kind) throw new Error(`Unknown attribute kind: ${name}`);
  return kind;
};
