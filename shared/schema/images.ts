/**
 * Where the breed pictures are served from. The tables hold each picture's path on the host
 * (`breeds/<slug>/<view>.<hash>.png`, breedImagePath in shared/dataset/build.ts), so moving the
 * pictures changes this one value, not the data.
 * Both runtimes serve the same public host, since they answer from the same dataset.
 */
export const IMAGE_BASE_URL = "https://images.iiinu.io/";

/** The URL of the picture at `path` on the image host. */
export const imageUrl = (path: string): string => new URL(path, IMAGE_BASE_URL).href;

/** An image's alt text: the language's template with the breed's name and the view's word. */
export const imageAlt = (template: string, name: string, view: string): string =>
  // Functions, so that a "$" in a name is not read as a replacement pattern.
  template.replace("{name}", () => name).replace("{view}", () => view);
