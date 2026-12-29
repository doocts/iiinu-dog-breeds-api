/**
 * Global ids: the type name and the row's key (one slug, or the slugs of a composite key such
 * as a kennel club group's club and slug), joined with ":" and base64url-encoded so that
 * clients treat them as opaque. Slugs never hold ":".
 */

const SEPARATOR = ":";

export type DecodedId = { typeName: string; key: readonly string[] };

/** base64url without padding, of text whose characters are all below U+0100. */
export const toBase64Url = (text: string): string =>
  btoa(text).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** The text of a base64url string without padding, or null when it is not one. */
export const fromBase64Url = (id: string): string | null => {
  if (!/^[A-Za-z0-9_-]+$/.test(id)) return null;
  try {
    return atob(id.replace(/-/g, "+").replace(/_/g, "/"));
  } catch {
    return null;
  }
};

export const encodeId = (typeName: string, key: string | readonly string[]): string => {
  const parts = typeof key === "string" ? [key] : key;
  if (parts.length === 0 || parts.some((part) => part === "" || part.includes(SEPARATOR)))
    throw new Error(`Cannot make an id of ${typeName} from ${JSON.stringify(parts)}`);
  return toBase64Url([typeName, ...parts].join(SEPARATOR));
};

/** The type and key of an id, or null when the text is not an id this API made. */
export const decodeId = (id: string): DecodedId | null => {
  const text = fromBase64Url(id);
  if (text === null) return null;
  const [typeName, ...key] = text.split(SEPARATOR);
  if (!typeName || key.length === 0 || key.some((part) => part === "")) return null;
  // Only the one spelling encodeId writes, so that an id has a single form.
  if (encodeId(typeName, key) !== id) return null;
  return { typeName, key };
};
