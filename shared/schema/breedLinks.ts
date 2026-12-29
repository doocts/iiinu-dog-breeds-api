/**
 * Which breeds each attribute value, disease, kennel club and group has, read from the link
 * tables whole, once per request (or per isolate, through the value cache), and grouped in
 * memory. A list of every value's breeds then costs one statement however many values and
 * breeds there are, and no statement binds a value per breed (D1 takes at most 100 bound
 * values in one). The breed filters intersect these lists instead of sending SQL.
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

/** The breeds each kennel club recognizes and files in each of its groups. */
export type RecognitionBreeds = Readonly<{
  /** By club slug, every breed the club recognizes, filed in a group or not. */
  byClub: BreedSlugsByValue;
  /** By `groupKey`, the breeds filed in the group itself (not those below it). */
  byGroup: BreedSlugsByValue;
}>;

/** The breeds of every kennel club and group, from one read of the recognitions. */
export const loadRecognitionBreeds = async (prisma: PrismaClient): Promise<RecognitionBreeds> => {
  const recognitions = await prisma.breedRecognition.findMany({
    select: { breedSlug: true, kennelClubSlug: true, groupSlug: true },
  });
  return Object.freeze({
    byClub: group(
      recognitions.map(({ breedSlug, kennelClubSlug }) => ({ key: kennelClubSlug, breedSlug })),
    ),
    byGroup: group(
      recognitions.flatMap(({ breedSlug, kennelClubSlug, groupSlug }) =>
        groupSlug === null ? [] : [{ key: groupKey(kennelClubSlug, groupSlug), breedSlug }],
      ),
    ),
  });
};
