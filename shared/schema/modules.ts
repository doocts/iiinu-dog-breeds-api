import { attributesModule } from "./attributes";
import { breedModule } from "./breed";
import { diseasesModule } from "./diseases";
import type { SchemaModule } from "./module";

/** The parts of the schema beside the foundation in typeDefs.ts and resolvers/index.ts. */
export const SCHEMA_MODULES: readonly SchemaModule[] = [
  attributesModule,
  diseasesModule,
  breedModule,
];
