-- Auto-generated init file for Cloudflare D1

PRAGMA foreign_keys = OFF;
PRAGMA defer_foreign_keys = ON;

-- Drop existing tables
DROP TABLE IF EXISTS "BreedRecognition";
DROP TABLE IF EXISTS "KennelClubGroupTranslation";
DROP TABLE IF EXISTS "KennelClubGroup";
DROP TABLE IF EXISTS "KennelClubTranslation";
DROP TABLE IF EXISTS "KennelClub";
DROP TABLE IF EXISTS "BreedAttribute";
DROP TABLE IF EXISTS "AttributeTranslation";
DROP TABLE IF EXISTS "BreedDisease";
DROP TABLE IF EXISTS "DiseaseTranslation";
DROP TABLE IF EXISTS "Attribute";
DROP TABLE IF EXISTS "BreedField";
DROP TABLE IF EXISTS "BreedImage";
DROP TABLE IF EXISTS "BreedFormerSlug";
DROP TABLE IF EXISTS "BreedAlternativeName";
DROP TABLE IF EXISTS "BreedTranslation";
DROP TABLE IF EXISTS "Disease";
DROP TABLE IF EXISTS "AttributeKind";
DROP TABLE IF EXISTS "Breed";
DROP TABLE IF EXISTS "Locale";

-- Recreate schema
-- CreateTable
CREATE TABLE "Locale" (
    "code" TEXT NOT NULL PRIMARY KEY,
    "tag" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "endonym" TEXT NOT NULL,
    "imageViewSide" TEXT NOT NULL,
    "imageViewFront" TEXT NOT NULL,
    "imageAltTemplate" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "Breed" (
    "slug" TEXT NOT NULL PRIMARY KEY,
    "heightMin" REAL,
    "heightMax" REAL,
    "weightMin" REAL,
    "weightMax" REAL,
    "lifeExpectancy" REAL,
    "updatedAt" TEXT NOT NULL
);

-- CreateTable
CREATE TABLE "BreedTranslation" (
    "breedSlug" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "reading" TEXT,
    "sortOrder" INTEGER NOT NULL,
    "indexHeading" TEXT NOT NULL,
    "description" TEXT,
    "history" TEXT,
    "features" TEXT,
    "traits" TEXT,
    "health" TEXT,
    "notes" TEXT,
    "origin" TEXT,
    "isFallback" BOOLEAN NOT NULL,
    "isHumanReviewed" BOOLEAN NOT NULL,
    "updatedAt" TEXT NOT NULL,

    PRIMARY KEY ("breedSlug", "locale"),
    CONSTRAINT "BreedTranslation_breedSlug_fkey" FOREIGN KEY ("breedSlug") REFERENCES "Breed" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BreedTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BreedAlternativeName" (
    "breedSlug" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    PRIMARY KEY ("breedSlug", "locale", "name"),
    CONSTRAINT "BreedAlternativeName_breedSlug_fkey" FOREIGN KEY ("breedSlug") REFERENCES "Breed" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BreedAlternativeName_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BreedFormerSlug" (
    "formerSlug" TEXT NOT NULL PRIMARY KEY,
    "breedSlug" TEXT NOT NULL,
    CONSTRAINT "BreedFormerSlug_breedSlug_fkey" FOREIGN KEY ("breedSlug") REFERENCES "Breed" ("slug") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BreedImage" (
    "breedSlug" TEXT NOT NULL,
    "view" TEXT NOT NULL,
    "path" TEXT NOT NULL,
    "width" INTEGER NOT NULL,
    "height" INTEGER NOT NULL,
    "contentType" TEXT NOT NULL,

    PRIMARY KEY ("breedSlug", "view"),
    CONSTRAINT "BreedImage_breedSlug_fkey" FOREIGN KEY ("breedSlug") REFERENCES "Breed" ("slug") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "AttributeKind" (
    "kind" TEXT NOT NULL PRIMARY KEY,
    "position" INTEGER NOT NULL
);

-- CreateTable
CREATE TABLE "BreedField" (
    "field" TEXT NOT NULL PRIMARY KEY,
    "kind" TEXT NOT NULL,
    "cardinality" TEXT NOT NULL,
    "listsBreeds" BOOLEAN NOT NULL,
    CONSTRAINT "BreedField_kind_fkey" FOREIGN KEY ("kind") REFERENCES "AttributeKind" ("kind") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Attribute" (
    "kind" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "parentSlug" TEXT,
    "position" INTEGER NOT NULL,
    "hexCodes" TEXT,
    "isoCode" TEXT,
    "countryKind" TEXT,

    PRIMARY KEY ("kind", "slug"),
    CONSTRAINT "Attribute_kind_fkey" FOREIGN KEY ("kind") REFERENCES "AttributeKind" ("kind") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "Attribute_kind_parentSlug_fkey" FOREIGN KEY ("kind", "parentSlug") REFERENCES "Attribute" ("kind", "slug") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "AttributeTranslation" (
    "kind" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "reading" TEXT,
    "sortOrder" INTEGER NOT NULL,
    "indexHeading" TEXT,
    "isFallback" BOOLEAN NOT NULL,

    PRIMARY KEY ("kind", "slug", "locale"),
    CONSTRAINT "AttributeTranslation_kind_slug_fkey" FOREIGN KEY ("kind", "slug") REFERENCES "Attribute" ("kind", "slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "AttributeTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BreedAttribute" (
    "breedSlug" TEXT NOT NULL,
    "field" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "cardinality" TEXT NOT NULL,

    PRIMARY KEY ("breedSlug", "field", "slug"),
    CONSTRAINT "BreedAttribute_breedSlug_fkey" FOREIGN KEY ("breedSlug") REFERENCES "Breed" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BreedAttribute_kind_slug_fkey" FOREIGN KEY ("kind", "slug") REFERENCES "Attribute" ("kind", "slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BreedAttribute_field_kind_cardinality_fkey" FOREIGN KEY ("field", "kind", "cardinality") REFERENCES "BreedField" ("field", "kind", "cardinality") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "Disease" (
    "slug" TEXT NOT NULL PRIMARY KEY,
    "position" INTEGER NOT NULL
);

-- CreateTable
CREATE TABLE "DiseaseTranslation" (
    "diseaseSlug" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "reading" TEXT,
    "sortOrder" INTEGER NOT NULL,
    "indexHeading" TEXT NOT NULL,
    "description" TEXT,
    "sourceUrl" TEXT,
    "sourceTitle" TEXT,
    "sourcePublisher" TEXT,
    "isFallback" BOOLEAN NOT NULL,

    PRIMARY KEY ("diseaseSlug", "locale"),
    CONSTRAINT "DiseaseTranslation_diseaseSlug_fkey" FOREIGN KEY ("diseaseSlug") REFERENCES "Disease" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "DiseaseTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BreedDisease" (
    "breedSlug" TEXT NOT NULL,
    "diseaseSlug" TEXT NOT NULL,
    "position" INTEGER NOT NULL,

    PRIMARY KEY ("breedSlug", "diseaseSlug"),
    CONSTRAINT "BreedDisease_breedSlug_fkey" FOREIGN KEY ("breedSlug") REFERENCES "Breed" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BreedDisease_diseaseSlug_fkey" FOREIGN KEY ("diseaseSlug") REFERENCES "Disease" ("slug") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "KennelClub" (
    "slug" TEXT NOT NULL PRIMARY KEY,
    "abbreviation" TEXT NOT NULL,
    "countryAttributeKind" TEXT NOT NULL DEFAULT 'countries',
    "countrySlug" TEXT,
    "websiteUrl" TEXT,
    "position" INTEGER NOT NULL,
    CONSTRAINT "KennelClub_countryAttributeKind_countrySlug_fkey" FOREIGN KEY ("countryAttributeKind", "countrySlug") REFERENCES "Attribute" ("kind", "slug") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "KennelClubTranslation" (
    "kennelClubSlug" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "isFallback" BOOLEAN NOT NULL,

    PRIMARY KEY ("kennelClubSlug", "locale"),
    CONSTRAINT "KennelClubTranslation_kennelClubSlug_fkey" FOREIGN KEY ("kennelClubSlug") REFERENCES "KennelClub" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "KennelClubTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "KennelClubGroup" (
    "kennelClubSlug" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "parentSlug" TEXT,
    "position" INTEGER NOT NULL,

    PRIMARY KEY ("kennelClubSlug", "slug"),
    CONSTRAINT "KennelClubGroup_kennelClubSlug_fkey" FOREIGN KEY ("kennelClubSlug") REFERENCES "KennelClub" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "KennelClubGroup_kennelClubSlug_parentSlug_fkey" FOREIGN KEY ("kennelClubSlug", "parentSlug") REFERENCES "KennelClubGroup" ("kennelClubSlug", "slug") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- CreateTable
CREATE TABLE "KennelClubGroupTranslation" (
    "kennelClubSlug" TEXT NOT NULL,
    "groupSlug" TEXT NOT NULL,
    "locale" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "isFallback" BOOLEAN NOT NULL,

    PRIMARY KEY ("kennelClubSlug", "groupSlug", "locale"),
    CONSTRAINT "KennelClubGroupTranslation_kennelClubSlug_groupSlug_fkey" FOREIGN KEY ("kennelClubSlug", "groupSlug") REFERENCES "KennelClubGroup" ("kennelClubSlug", "slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "KennelClubGroupTranslation_locale_fkey" FOREIGN KEY ("locale") REFERENCES "Locale" ("code") ON DELETE RESTRICT ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "BreedRecognition" (
    "breedSlug" TEXT NOT NULL,
    "kennelClubSlug" TEXT NOT NULL,
    "groupSlug" TEXT,
    "status" TEXT NOT NULL,
    "standardNumber" TEXT,
    "standardUrl" TEXT,

    PRIMARY KEY ("breedSlug", "kennelClubSlug"),
    CONSTRAINT "BreedRecognition_breedSlug_fkey" FOREIGN KEY ("breedSlug") REFERENCES "Breed" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BreedRecognition_kennelClubSlug_fkey" FOREIGN KEY ("kennelClubSlug") REFERENCES "KennelClub" ("slug") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "BreedRecognition_kennelClubSlug_groupSlug_fkey" FOREIGN KEY ("kennelClubSlug", "groupSlug") REFERENCES "KennelClubGroup" ("kennelClubSlug", "slug") ON DELETE NO ACTION ON UPDATE NO ACTION
);

-- CreateIndex
CREATE UNIQUE INDEX "Locale_tag_key" ON "Locale"("tag");

-- CreateIndex
CREATE INDEX "BreedTranslation_locale_sortOrder_idx" ON "BreedTranslation"("locale", "sortOrder");

-- CreateIndex
CREATE INDEX "BreedAlternativeName_locale_idx" ON "BreedAlternativeName"("locale");

-- CreateIndex
CREATE UNIQUE INDEX "BreedField_field_kind_cardinality_key" ON "BreedField"("field", "kind", "cardinality");

-- CreateIndex
CREATE INDEX "AttributeTranslation_locale_kind_idx" ON "AttributeTranslation"("locale", "kind");

-- CreateIndex
CREATE INDEX "BreedAttribute_field_slug_breedSlug_idx" ON "BreedAttribute"("field", "slug", "breedSlug");

-- CreateIndex
CREATE INDEX "BreedAttribute_kind_slug_idx" ON "BreedAttribute"("kind", "slug");

-- CreateIndex
CREATE UNIQUE INDEX "BreedAttribute_breedSlug_field_key" ON "BreedAttribute"("breedSlug", "field") WHERE "cardinality" = 'one';

-- CreateIndex
CREATE INDEX "BreedDisease_diseaseSlug_idx" ON "BreedDisease"("diseaseSlug");

-- CreateIndex
CREATE UNIQUE INDEX "KennelClub_abbreviation_key" ON "KennelClub"("abbreviation");

-- CreateIndex
CREATE INDEX "BreedRecognition_kennelClubSlug_groupSlug_idx" ON "BreedRecognition"("kennelClubSlug", "groupSlug");

PRAGMA foreign_keys = ON;