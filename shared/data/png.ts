/** Reads the size of a PNG picture from its header. */
import { closeSync, openSync, readSync } from "node:fs";

const SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** The signature, then the IHDR chunk's length and type, then its width and height. */
const HEADER_LENGTH = 24;

export type PngSize = { width: number; height: number };

/**
 * The width and height in the file's IHDR chunk, which the PNG format puts first, or undefined
 * when the file does not start like a PNG. Only the header is read.
 */
export function readPngSize(path: string): PngSize | undefined {
  const header = Buffer.alloc(HEADER_LENGTH);
  const descriptor = openSync(path, "r");
  let length: number;
  try {
    length = readSync(descriptor, header, 0, HEADER_LENGTH, 0);
  } finally {
    closeSync(descriptor);
  }
  if (
    length < HEADER_LENGTH ||
    !header.subarray(0, 8).equals(SIGNATURE) ||
    header.toString("latin1", 12, 16) !== "IHDR"
  ) {
    return undefined;
  }
  const width = header.readUInt32BE(16);
  const height = header.readUInt32BE(20);
  return width > 0 && height > 0 ? { width, height } : undefined;
}
