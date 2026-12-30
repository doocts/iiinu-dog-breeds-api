/**
 * The dataset: every row the API answers from, built from `data/` by buildRows (build.ts). The
 * Worker bundles it as one JSON file and Node builds it when it starts; either way the snapshot
 * (shared/schema/snapshot.ts) is made from these rows and nothing else.
 *
 * Values are as the data writes them; what the data leaves out is null. Lists of values keep the
 * order of their files in `position`, which counts from 0 within each kind, club, breed or field.
 */

export type LocaleRow = {
  code: string;
  tag: string;
  position: number;
  endonym: string;
  imageViewSide: string;
  imageViewFront: string;
  imageAltTemplate: string;
};

export type AttributeKindRow = { kind: string; position: number };

export type BreedFieldRow = {
  field: string;
  kind: string;
  cardinality: string;
  listsBreeds: boolean;
};

export type AttributeRow = {
  kind: string;
  slug: string;
  parentSlug: string | null;
  position: number;
  hexCodes: string | null;
  isoCode: string | null;
  countryKind: string | null;
};

export type AttributeTranslationRow = {
  kind: string;
  slug: string;
  locale: string;
  name: string;
  description: string | null;
  reading: string | null;
  sortOrder: number;
  indexHeading: string | null;
  isFallback: boolean;
};

export type DiseaseRow = { slug: string; position: number };

export type DiseaseTranslationRow = {
  diseaseSlug: string;
  locale: string;
  name: string;
  reading: string | null;
  sortOrder: number;
  indexHeading: string;
  description: string | null;
  sourceUrl: string | null;
  sourceTitle: string | null;
  sourcePublisher: string | null;
  isFallback: boolean;
};

export type KennelClubRow = {
  slug: string;
  abbreviation: string;
  countryAttributeKind: string;
  countrySlug: string | null;
  websiteUrl: string | null;
  position: number;
};

export type KennelClubTranslationRow = {
  kennelClubSlug: string;
  locale: string;
  name: string;
  isFallback: boolean;
};

export type KennelClubGroupRow = {
  kennelClubSlug: string;
  slug: string;
  parentSlug: string | null;
  position: number;
};

export type KennelClubGroupTranslationRow = {
  kennelClubSlug: string;
  groupSlug: string;
  locale: string;
  name: string;
  description: string | null;
  isFallback: boolean;
};

export type BreedRow = {
  slug: string;
  heightMin: number | null;
  heightMax: number | null;
  weightMin: number | null;
  weightMax: number | null;
  lifeExpectancy: number | null;
  updatedAt: string;
};

export type BreedTranslationRow = {
  breedSlug: string;
  locale: string;
  name: string;
  reading: string | null;
  sortOrder: number;
  indexHeading: string;
  description: string | null;
  history: string | null;
  features: string | null;
  traits: string | null;
  health: string | null;
  notes: string | null;
  origin: string | null;
  isFallback: boolean;
  isHumanReviewed: boolean;
  updatedAt: string;
};

export type BreedAlternativeNameRow = {
  breedSlug: string;
  locale: string;
  name: string;
  position: number;
};

export type BreedFormerSlugRow = { formerSlug: string; breedSlug: string };

export type BreedImageRow = {
  breedSlug: string;
  view: string;
  path: string;
  width: number;
  height: number;
  contentType: string;
};

export type BreedAttributeRow = {
  breedSlug: string;
  field: string;
  kind: string;
  slug: string;
  position: number;
  cardinality: string;
};

export type BreedDiseaseRow = { breedSlug: string; diseaseSlug: string; position: number };

export type BreedRecognitionRow = {
  breedSlug: string;
  kennelClubSlug: string;
  groupSlug: string | null;
  status: string;
  standardNumber: string | null;
};

/** The rows of each table. */
export type DatasetRows = {
  Locale: LocaleRow[];
  AttributeKind: AttributeKindRow[];
  BreedField: BreedFieldRow[];
  Attribute: AttributeRow[];
  AttributeTranslation: AttributeTranslationRow[];
  Disease: DiseaseRow[];
  DiseaseTranslation: DiseaseTranslationRow[];
  KennelClub: KennelClubRow[];
  KennelClubTranslation: KennelClubTranslationRow[];
  KennelClubGroup: KennelClubGroupRow[];
  KennelClubGroupTranslation: KennelClubGroupTranslationRow[];
  Breed: BreedRow[];
  BreedTranslation: BreedTranslationRow[];
  BreedAlternativeName: BreedAlternativeNameRow[];
  BreedFormerSlug: BreedFormerSlugRow[];
  BreedImage: BreedImageRow[];
  BreedAttribute: BreedAttributeRow[];
  BreedDisease: BreedDiseaseRow[];
  BreedRecognition: BreedRecognitionRow[];
};

/** The rows with what `meta` answers about them. */
export type Dataset = Readonly<{
  /** The first 16 hex characters of the SHA-256 of the rows' JSON: changes with any row. */
  version: string;
  /** When the rows were built, as an ISO 8601 date-time in UTC. */
  builtAt: string;
  rows: DatasetRows;
}>;
