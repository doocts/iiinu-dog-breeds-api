/**
 * pnpm upload:images [--dry-run]: uploads every picture in data/ that the image bucket does not
 * have yet, under the path the API returns for it (images.ts). The Deploy workflow runs it before
 * the release, so the API never returns a URL with no file behind it. It needs
 * CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID and R2_SECRET_ACCESS_KEY and exits 1 without them, or
 * on any failure. --dry-run needs none: it lists every picture's key without contacting the bucket.
 */
import * as path from "node:path";
import { createR2Store, IMAGE_BUCKET, listPictures, publishPictures } from "./images";

const DATA_ROOT = path.join(__dirname, "..", "..", "data");

const main = async () => {
  if (process.argv.includes("--dry-run")) {
    const pictures = listPictures(DATA_ROOT);
    for (const { key } of pictures) console.log(key);
    console.log(
      `upload:images: ${pictures.length} pictures in data/; a run uploads those not yet in ${IMAGE_BUCKET}.`,
    );
    return;
  }
  // Before reading data/, so that a job without credentials stops at once.
  const store = createR2Store(process.env);
  const pictures = listPictures(DATA_ROOT);
  const { present, uploaded } = await publishPictures(pictures, store);
  for (const key of uploaded) console.log(`uploaded ${key}`);
  console.log(
    `upload:images: ${uploaded.length} uploaded, ${present} already in ${IMAGE_BUCKET}, of ${pictures.length} pictures.`,
  );
};

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
