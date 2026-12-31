/**
 * Publishes the breed pictures in data/ to the image host before a release deploys the Worker
 * that returns their URLs. Each picture goes under the path the dataset gives it
 * (breedImagePath), which holds the hash of its bytes, so a path's object never changes: one
 * that is already there is skipped, and nothing is ever deleted or overwritten. Old paths keep
 * serving cached pages, earlier Worker versions after a rollback and links from elsewhere.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { AwsClient } from "aws4fetch";
import { loadSourceData } from "../../shared/data/load";
import { breedImagePath, IMAGE_CONTENT_TYPE } from "../../shared/dataset/build";

/** The R2 bucket the image host (IMAGE_BASE_URL) serves. */
export const IMAGE_BUCKET = "iiinu-io";
/** Prefix under which all breed pictures live in the bucket. */
const BREED_IMAGE_PREFIX = "breeds/";
/** The paths hold the content's hash, so the object at one never changes. */
const CACHE_CONTROL = "public, max-age=31536000, immutable";
const CONCURRENCY = 16;
const ATTEMPTS = 4;
const REQUEST_TIMEOUT_MS = 60_000;
const LIST_PAGE_SIZE = 1000;

export type Picture = { key: string; file: string };

/** Every picture in the data, with the key it is served under and its file. */
export const listPictures = (dataRoot: string): Picture[] =>
  loadSourceData(dataRoot).breeds.flatMap((breed) =>
    breed.images.map((image) => ({
      key: breedImagePath(breed.slug, image),
      file: join(dataRoot, image.file),
    })),
  );

/** The bucket, as the upload needs it: no delete, and put is only called for a missing key. */
export type ImageStore = {
  listKeys: (prefix: string) => Promise<Set<string>>;
  put: (key: string, body: Uint8Array) => Promise<void>;
};

export class PublishError extends Error {
  constructor(readonly failures: { key: string; error: unknown }[]) {
    super(
      `Could not publish ${failures.length} picture(s):\n${failures
        .map(({ key, error }) => `  ${key}: ${error instanceof Error ? error.message : error}`)
        .join("\n")}`,
    );
    this.name = "PublishError";
  }
}

/** Runs `task` on every item, at most `limit` at a time, and returns the items that failed. */
const eachLimited = async <T>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<void>,
): Promise<{ item: T; error: unknown }[]> => {
  const failures: { item: T; error: unknown }[] = [];
  let next = 0;
  const worker = async () => {
    while (next < items.length) {
      const item = items[next++] as T;
      try {
        await task(item);
      } catch (error) {
        failures.push({ item, error });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return failures;
};

/**
 * Uploads every picture whose key the store does not have yet. Existing keys are listed in bulk
 * via ListObjectsV2 (1,000 per page) instead of one HEAD per picture. Any upload failure throws a
 * PublishError naming each key once the rest are done: a release must not go out with URLs that
 * have no file behind them.
 */
export const publishPictures = async (
  pictures: readonly Picture[],
  store: ImageStore,
  { concurrency = CONCURRENCY, readFile = (file: string): Uint8Array => readFileSync(file) } = {},
): Promise<{ present: number; uploaded: string[] }> => {
  const existing = await store.listKeys(BREED_IMAGE_PREFIX);
  const missing = pictures.filter((picture) => !existing.has(picture.key));
  const uploadFailures = await eachLimited(missing, concurrency, (picture) =>
    store.put(picture.key, readFile(picture.file)),
  );
  if (uploadFailures.length > 0) {
    throw new PublishError(uploadFailures.map(({ item, error }) => ({ key: item.key, error })));
  }
  return {
    present: pictures.length - missing.length,
    uploaded: missing.map(({ key }) => key).sort(),
  };
};

const XML_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
};

const decodeXml = (value: string): string =>
  value.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|[a-z]+);/g, (entity, body: string) => {
    if (body.startsWith("#x")) return String.fromCodePoint(Number.parseInt(body.slice(2), 16));
    if (body.startsWith("#")) return String.fromCodePoint(Number.parseInt(body.slice(1), 10));
    return XML_ENTITIES[body] ?? entity;
  });

/** Parses one S3 ListObjectsV2 XML page into its keys and continuation token, if truncated. */
export const parseListObjectsV2 = (
  xml: string,
): { keys: string[]; nextContinuationToken: string | null } => {
  const keys: string[] = [];
  for (const match of xml.matchAll(/<Key>([\s\S]*?)<\/Key>/g)) {
    const raw = match[1];
    if (raw !== undefined) keys.push(decodeXml(raw));
  }
  const truncated = /<IsTruncated>\s*true\s*<\/IsTruncated>/i.test(xml);
  const tokenMatch = truncated
    ? xml.match(/<NextContinuationToken>([\s\S]*?)<\/NextContinuationToken>/)
    : null;
  const nextContinuationToken = tokenMatch?.[1] ? decodeXml(tokenMatch[1]) : null;
  return { keys, nextContinuationToken };
};

export const R2_VARIABLES = ["CLOUDFLARE_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY"];

/**
 * The bucket through R2's S3-compatible API, with the credentials in `environment`. Throws when
 * any is missing: skipping the upload would release URLs with no files behind them.
 */
export const createR2Store = (
  environment: Record<string, string | undefined>,
  bucket = IMAGE_BUCKET,
): ImageStore => {
  const missing = R2_VARIABLES.filter((name) => !environment[name]);
  if (missing.length > 0) {
    throw new Error(`Cannot publish the pictures: ${missing.join(", ")} not set.`);
  }
  const client = new AwsClient({
    accessKeyId: environment.R2_ACCESS_KEY_ID as string,
    secretAccessKey: environment.R2_SECRET_ACCESS_KEY as string,
    service: "s3",
    region: "auto",
    // Retried below, where a network error is retried as well as a 429 or 5xx answer.
    retries: 0,
  });
  const endpoint = `https://${environment.CLOUDFLARE_ACCOUNT_ID}.r2.cloudflarestorage.com/${bucket}/`;

  const send = async (url: string, init: RequestInit): Promise<Response> => {
    for (let attempt = 1; ; attempt++) {
      try {
        const response = await client.fetch(url, {
          ...init,
          signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        });
        if ((response.status !== 429 && response.status < 500) || attempt === ATTEMPTS) {
          return response;
        }
        await response.body?.cancel();
      } catch (error) {
        if (attempt === ATTEMPTS) throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 250 * 2 ** attempt));
    }
  };
  const failure = async (method: string, response: Response) =>
    new Error(`${method} answered ${response.status} ${(await response.text()).slice(0, 200)}`);

  return {
    listKeys: async (prefix) => {
      const keys = new Set<string>();
      let continuationToken: string | null = null;
      do {
        const url = new URL(endpoint.slice(0, -1));
        url.searchParams.set("list-type", "2");
        url.searchParams.set("max-keys", String(LIST_PAGE_SIZE));
        url.searchParams.set("prefix", prefix);
        if (continuationToken) url.searchParams.set("continuation-token", continuationToken);
        const response = await send(url.href, { method: "GET" });
        if (!response.ok) throw await failure("LIST", response);
        const page = parseListObjectsV2(await response.text());
        for (const key of page.keys) keys.add(key);
        continuationToken = page.nextContinuationToken;
      } while (continuationToken);
      return keys;
    },
    put: async (key, body) => {
      const response = await send(new URL(key, endpoint).href, {
        method: "PUT",
        body,
        headers: { "content-type": IMAGE_CONTENT_TYPE, "cache-control": CACHE_CONTROL },
      });
      if (!response.ok) throw await failure("PUT", response);
      await response.body?.cancel();
    },
  };
};
