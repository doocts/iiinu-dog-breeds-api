/** Reads a PNG picture: its size from the header, and the hash of its bytes. */
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** The signature, then the IHDR chunk's length and type, then its width and height. */
const HEADER_LENGTH = 24;
/**
 * Hex characters of the SHA-256 kept in a picture's URL: 64 bits, as many as the dataset's
 * version keeps. A shorter prefix would look tidier, but two pictures of the same breed and view
 * whose prefixes collide would publish the new one under the old one's key, which the upload
 * skips as already present.
 */
const CONTENT_HASH_LENGTH = 16;

export type PngPicture = { width: number; height: number; contentHash: string };

/** The first hex characters of the SHA-256 of a picture's bytes, which its URL holds. */
const contentHashOf = (bytes: Uint8Array): string =>
  createHash("sha256").update(bytes).digest("hex").slice(0, CONTENT_HASH_LENGTH);

/**
 * The width and height in the file's IHDR chunk, which the PNG format puts first, and the
 * hash of the whole file, or undefined when the file does not start like a PNG.
 */
export function readPng(path: string): PngPicture | undefined {
  const bytes = readFileSync(path);
  if (
    bytes.length < HEADER_LENGTH ||
    !bytes.subarray(0, 8).equals(SIGNATURE) ||
    bytes.toString("latin1", 12, 16) !== "IHDR"
  ) {
    return undefined;
  }
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height, contentHash: contentHashOf(bytes) } : undefined;
}
