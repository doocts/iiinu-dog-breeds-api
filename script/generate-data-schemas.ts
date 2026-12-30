/**
 * pnpm data:schemas [root]: writes the JSON Schemas of the source data files to `<root>/schemas/`
 * (default `data/schemas/`), from the zod definitions in shared/data/schema.ts. Slugs come from
 * the values files, so editors can complete them. CI regenerates the schemas and fails when the
 * committed ones differ.
 */
import { existsSync, mkdirSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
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
  kennelClubValuesSchema,
  localeWordsSchema,
} from "../shared/data/schema";
import { ATTRIBUTE_KINDS } from "../shared/registry/attributes";
import { LOCALES } from "../shared/registry/locales";

const ROOT = process.argv[2] ?? "data";
const OUTPUT = join(ROOT, "schemas");

if (!existsSync(ROOT)) {
  console.error(`data:schemas: the data folder ${ROOT}/ does not exist.`);
  process.exitCode = 1;
} else {
  const slugs = readSlugSets(ROOT);
  const schemas: Record<string, z.ZodType> = {
    breed: breedSchema(slugs),
    "disease-values": diseaseValuesSchema,
    "kennel-club-values": kennelClubValuesSchema,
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
    // What a file may hold: a list with a default may be left out.
    const jsonSchema = z.toJSONSchema(schema, { target: "draft-2020-12", io: "input" });
    writeFileSync(join(OUTPUT, file), `${JSON.stringify(jsonSchema, null, 2)}\n`);
    written.add(file);
  }
  // Only schema files of a kind or language that no longer exists; anything else is not ours.
  for (const file of readdirSync(OUTPUT)) {
    const path = join(OUTPUT, file);
    if (file.endsWith(".schema.json") && !written.has(file) && statSync(path).isFile()) {
      rmSync(path);
    }
  }
  console.log(`data:schemas: wrote ${written.size} schemas to ${OUTPUT}/.`);
}
