/**
 * Which breeds each attribute value, disease and kennel club group has, read from the link tables whole, once per
 * request, and grouped in memory. A list of every value's breeds then costs one statement
 * however many values and breeds there are, and no statement binds a value per breed (D1 takes
 * at most 100 bound values in one).
 */
import type { PrismaClient } from "@prisma/client";
import { type AttributeKindName, BREED_FIELDS } from "../registry/attributes";
import { frozenList, frozenMap } from "./valueCache";

/** The slugs of the breeds of each value, in slug order, by "<kind>:<slug>" or disease slug. */
export type BreedSlugsByValue = ReadonlyMap<string, readonly string[]>;

/** The fields a kind's values list their breeds by: `size`, not `kennelClubSize`. */
const LISTING_FIELDS = BREED_FIELDS.filter((field) => field.listsBreeds).map(
  (field) => field.field,
);

export const attributeKey = (kind: AttributeKindName, slug: string) => `${kind}:${slug}`;

const group = (pairs: readonly { key: string; breedSlug: string }[]): BreedSlugsByValue => {
  const grouped = new Map<string, string[]>();
  for (const { key, breedSlug } of pairs) {
    const slugs = grouped.get(key);
    if (slugs) slugs.push(breedSlug);
    else grouped.set(key, [breedSlug]);
  }
  // Frozen: a value cache hands the same lists to every later request.
  return frozenMap([...grouped].map(([key, slugs]) => [key, frozenList(slugs.sort())]));
};

/** The breeds of every attribute value, by `attributeKey`. */
export const loadAttributeBreeds = async (prisma: PrismaClient): Promise<BreedSlugsByValue> => {
  const links = await prisma.breedAttribute.findMany({
    where: { field: { in: LISTING_FIELDS } },
    select: { breedSlug: true, kind: true, slug: true },
  });
  return group(
    links.map((link) => ({
      key: attributeKey(link.kind as AttributeKindName, link.slug),
      breedSlug: link.breedSlug,
    })),
  );
};

/** The breeds of every disease, by disease slug. */
export const loadDiseaseBreeds = async (prisma: PrismaClient): Promise<BreedSlugsByValue> => {
  const links = await prisma.breedDisease.findMany({
    select: { breedSlug: true, diseaseSlug: true },
  });
  return group(links.map((link) => ({ key: link.diseaseSlug, breedSlug: link.breedSlug })));
};

export const groupKey = (kennelClubSlug: string, groupSlug: string) =>
  `${kennelClubSlug}:${groupSlug}`;

/** The breeds filed in every kennel club group (not those below it), by `groupKey`. */
export const loadGroupBreeds = async (prisma: PrismaClient): Promise<BreedSlugsByValue> => {
  const recognitions = await prisma.breedRecognition.findMany({
    where: { groupSlug: { not: null } },
    select: { breedSlug: true, kennelClubSlug: true, groupSlug: true },
  });
  return group(
    recognitions.flatMap(({ breedSlug, kennelClubSlug, groupSlug }) =>
      groupSlug === null ? [] : [{ key: groupKey(kennelClubSlug, groupSlug), breedSlug }],
    ),
  );
};
