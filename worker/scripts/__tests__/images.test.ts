import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSourceData } from "../../../shared/data/load";
import { buildRows } from "../../../shared/dataset/build";
import {
  type ImageStore,
  listPictures,
  PublishError,
  parseListObjectsV2,
  publishPictures,
} from "../images";

const FIXTURE = join(__dirname, "../../../shared/data/__tests__/fixtures/data");
const REPO_ROOT = join(__dirname, "../../..");

/** A bucket in memory: the objects it holds, by key. */
const memoryStore = (objects: Map<string, Uint8Array>, failingKeys: string[] = []): ImageStore => ({
  listKeys: async (prefix) => new Set([...objects.keys()].filter((key) => key.startsWith(prefix))),
  put: async (key, body) => {
    if (failingKeys.includes(key)) throw new Error("connection reset");
    objects.set(key, body);
  },
});

describe("listPictures", () => {
  it("gives each picture the key the dataset returns its URL with", () => {
    const paths = buildRows(loadSourceData(FIXTURE)).BreedImage.map(({ path }) => path);
    const pictures = listPictures(FIXTURE);
    expect(pictures.map(({ key }) => key).sort()).toEqual([...paths].sort());
    // And the file uploaded under a key is the one whose bytes the key's hash comes from.
    for (const { key, file } of pictures) {
      const hash = createHash("sha256").update(readFileSync(file)).digest("hex").slice(0, 16);
      expect(key).toContain(`.${hash}.png`);
    }
  });
});

describe("publishPictures", () => {
  const pictures = listPictures(FIXTURE);
  const [first, second] = pictures as [(typeof pictures)[number], (typeof pictures)[number]];
  const kept = new Uint8Array([1, 2, 3]);

  it("uploads only the pictures the bucket lacks, and leaves the objects it has as they are", async () => {
    const objects = new Map([
      [first.key, kept],
      ["breeds/shiba-inu/side.0000000000000000.png", kept],
    ]);
    const result = await publishPictures(pictures, memoryStore(objects));
    expect(result).toEqual({ present: 1, uploaded: [second.key] });
    expect(objects).toEqual(
      new Map([
        [first.key, kept],
        ["breeds/shiba-inu/side.0000000000000000.png", kept],
        [second.key, readFileSync(second.file)],
      ]),
    );
  });

  it("fails naming the key of a picture it could not upload", async () => {
    const objects = new Map<string, Uint8Array>();
    await expect(publishPictures(pictures, memoryStore(objects, [second.key]))).rejects.toThrow(
      new PublishError([{ key: second.key, error: new Error("connection reset") }]).message,
    );
  });
});

describe("parseListObjectsV2", () => {
  it("extracts keys, decodes XML entities, and returns the continuation token when truncated", () => {
    const xml = [
      "<ListBucketResult>",
      "  <IsTruncated>true</IsTruncated>",
      "  <NextContinuationToken>tok&amp;1</NextContinuationToken>",
      "  <Contents><Key>breeds/shiba-inu/front.1111.png</Key></Contents>",
      "  <Contents><Key>breeds/a&amp;b/side.2222.png</Key></Contents>",
      "</ListBucketResult>",
    ].join("\n");
    expect(parseListObjectsV2(xml)).toEqual({
      keys: ["breeds/shiba-inu/front.1111.png", "breeds/a&b/side.2222.png"],
      nextContinuationToken: "tok&1",
    });
  });

  it("returns no continuation token on the final page or an empty bucket", () => {
    const xml = "<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>";
    expect(parseListObjectsV2(xml)).toEqual({ keys: [], nextContinuationToken: null });
  });
});

describe("pnpm upload:images", () => {
  it("exits with a failure when the credentials are missing", () => {
    const {
      CLOUDFLARE_ACCOUNT_ID: _accountId,
      R2_ACCESS_KEY_ID: _accessKeyId,
      R2_SECRET_ACCESS_KEY: _secretAccessKey,
      ...env
    } = process.env;
    const run = spawnSync(
      process.execPath,
      ["--import", "tsx", join(REPO_ROOT, "worker/scripts/upload-images.ts")],
      { cwd: REPO_ROOT, env, encoding: "utf8" },
    );
    expect(run.status).toBe(1);
    expect(run.stderr).toContain("not set");
  });
});
