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
  /** What one value of the kind is: the GraphQL type's description. */
  description: string;
  /** Names carry a reading in the languages that have one (see LOCALES). */
  hasReading: boolean;
  /** Values form a tree through `parent`. */
  isTree: boolean;
  columns: readonly AttributeColumn[];
};

export const ATTRIBUTE_KINDS = [
  {
    kind: "sizes",
    typeName: "Size",
    description: "A size class of dogs, from toy to giant.",
    hasReading: false,
    isTree: false,
    columns: [],
  },
  {
    kind: "breed-types",
    typeName: "BreedType",
    description: "What kind of dog a breed is: a purebred, a landrace or a designer cross.",
    hasReading: false,
    isTree: false,
    columns: [],
  },
  {
    kind: "statuses",
    typeName: "Status",
    description: "How a breed stands today, such as existent, rare, endangered or extinct.",
    hasReading: false,
    isTree: false,
    columns: [],
  },
  {
    kind: "roles",
    typeName: "Role",
    description:
      "A kind of work dogs were bred for, such as herding or hunting. Roles form a tree.",
    hasReading: true,
    isTree: true,
    columns: [],
  },
  {
    kind: "coat-types",
    typeName: "CoatType",
    description: "A kind of coat, such as double, curly or hairless.",
    hasReading: true,
    isTree: false,
    columns: [],
  },
  {
    kind: "body-shapes",
    typeName: "BodyShape",
    description: "A shape of body, such as square or rectangular.",
    hasReading: false,
    isTree: false,
    columns: [],
  },
  {
    kind: "head-shapes",
    typeName: "HeadShape",
    description: "A shape of skull, such as brachycephalic (short) or dolichocephalic (long).",
    hasReading: false,
    isTree: false,
    columns: [],
  },
  {
    kind: "leg-lengths",
    typeName: "LegLength",
    description: "A length of leg relative to the body.",
    hasReading: false,
    isTree: false,
    columns: [],
  },
  {
    kind: "countries",
    typeName: "Country",
    description:
      "A place a breed comes from: a continent, region, country or subdivision. Countries form a tree.",
    hasReading: true,
    isTree: true,
    columns: ["isoCode", "countryKind"],
  },
  {
    kind: "colors",
    typeName: "Color",
    description: "A coat color.",
    hasReading: true,
    isTree: false,
    columns: ["hexCodes"],
  },
  {
    kind: "patterns",
    typeName: "Pattern",
    description: "A coat pattern, such as brindle or harlequin.",
    hasReading: true,
    isTree: false,
    columns: [],
  },
  {
    kind: "eye-colors",
    typeName: "EyeColor",
    description: "An eye color.",
    hasReading: false,
    isTree: false,
    columns: ["hexCodes"],
  },
  {
    kind: "ear-types",
    typeName: "EarType",
    description: "A shape or carriage of ear, such as button or bat.",
    hasReading: false,
    isTree: false,
    columns: [],
  },
  {
    kind: "tail-types",
    typeName: "TailType",
    description: "A shape or carriage of tail, such as curl or bob.",
    hasReading: false,
    isTree: false,
    columns: [],
  },
] as const satisfies readonly AttributeKind[];

export type AttributeKindName = (typeof ATTRIBUTE_KINDS)[number]["kind"];

export type BreedField = {
  /** The key in `breed.yaml` and the GraphQL field on Breed. */
  field: string;
  kind: AttributeKindName;
  /** `one`: a slug, left out when not recorded. `many`: a list, `[]` when none is recorded. */
  cardinality: "one" | "many";
  /** The kind's values list their breeds by this field. Exactly one field per kind does. */
  listsBreeds: boolean;
};

/** In the order the fields appear in `breed.yaml`. */
export const BREED_FIELDS = [
  { field: "size", kind: "sizes", cardinality: "one", listsBreeds: true },
  // The size the kennel clubs give, next to `size` from the weight. A size's breeds are the
  // breeds of that size by weight, so this field does not list them.
  { field: "kennelClubSize", kind: "sizes", cardinality: "one", listsBreeds: false },
  { field: "breedType", kind: "breed-types", cardinality: "one", listsBreeds: true },
  { field: "status", kind: "statuses", cardinality: "one", listsBreeds: true },
  { field: "coatType", kind: "coat-types", cardinality: "one", listsBreeds: true },
  { field: "bodyShape", kind: "body-shapes", cardinality: "one", listsBreeds: true },
  { field: "headShape", kind: "head-shapes", cardinality: "one", listsBreeds: true },
  { field: "legLength", kind: "leg-lengths", cardinality: "one", listsBreeds: true },
  { field: "country", kind: "countries", cardinality: "one", listsBreeds: true },
  { field: "roles", kind: "roles", cardinality: "many", listsBreeds: true },
  { field: "colors", kind: "colors", cardinality: "many", listsBreeds: true },
  { field: "patterns", kind: "patterns", cardinality: "many", listsBreeds: true },
  { field: "eyeColors", kind: "eye-colors", cardinality: "many", listsBreeds: true },
  { field: "earTypes", kind: "ear-types", cardinality: "many", listsBreeds: true },
  { field: "tailTypes", kind: "tail-types", cardinality: "many", listsBreeds: true },
] as const satisfies readonly BreedField[];

export const attributeKindByName = (name: AttributeKindName): AttributeKind => {
  const kind = ATTRIBUTE_KINDS.find((candidate) => candidate.kind === name);
  if (!kind) throw new Error(`Unknown attribute kind: ${name}`);
  return kind;
};
