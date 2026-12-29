/**
 * pnpm data:schemas: writes the JSON Schemas of the seed data files to `data/schemas/`, from the
 * zod definitions in shared/data/schema.ts. Slugs come from the values files, so editors can
 * complete them. CI regenerates the schemas and fails when the committed ones differ.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { readSlugSets } from "../shared/data/load";
import {
  attributeLocaleSchema,
  attributeValuesSchema,
  breedLocaleSchema,
  breedSchema,
  diseaseLocaleSchema,
  diseaseValuesSchema,
  kennelClubGroupsSchema,
  kennelClubLocaleSchema,
  kennelClubSchema,
  localeWordsSchema,
} from "../shared/data/schema";
import { ATTRIBUTE_KINDS } from "../shared/registry/attributes";
import { LOCALES } from "../shared/registry/locales";

const ROOT = "data";
const OUTPUT = join(ROOT, "schemas");

if (!existsSync(ROOT)) {
  console.log(`data:schemas: no ${ROOT}/ folder, nothing to generate.`);
} else {
  const slugs = readSlugSets(ROOT);
  const schemas: Record<string, z.ZodType> = {
    breed: breedSchema(slugs),
    "disease-values": diseaseValuesSchema,
    "kennel-club": kennelClubSchema,
    "kennel-club-groups": kennelClubGroupsSchema,
    "kennel-club-locale": kennelClubLocaleSchema,
    "locale-words": localeWordsSchema,
  };
  for (const locale of LOCALES) {
    schemas[`breed-${locale.tag}`] = breedLocaleSchema(locale.code);
    schemas[`disease-${locale.tag}`] = diseaseLocaleSchema(locale.code);
  }
  for (const { kind } of ATTRIBUTE_KINDS) {
    schemas[`attribute-${kind}-values`] = attributeValuesSchema(kind);
    for (const locale of LOCALES) {
      schemas[`attribute-${kind}-${locale.tag}`] = attributeLocaleSchema(kind, locale.code);
    }
  }

  mkdirSync(OUTPUT, { recursive: true });
  const written = new Set<string>();
  for (const [name, schema] of Object.entries(schemas)) {
    const file = `${name}.schema.json`;
    const jsonSchema = z.toJSONSchema(schema, { target: "draft-2020-12" });
    writeFileSync(join(OUTPUT, file), `${JSON.stringify(jsonSchema, null, 2)}\n`);
    written.add(file);
  }
  for (const file of readdirSync(OUTPUT)) {
    if (!written.has(file)) rmSync(join(OUTPUT, file));
  }
  console.log(`data:schemas: wrote ${written.size} schemas to ${OUTPUT}/.`);
}
