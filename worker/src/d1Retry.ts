/**
 * Retries D1 reads that fail because the database is briefly overloaded. A burst of isolates
 * starting at once (right after a release empties the edge cache, or a crawler) can queue more
 * reads than D1 takes at once; Cloudflare recommends retrying those with backoff.
 * Only that error is retried: a bad query or a missing table fails the same way every time.
 */

/**
 * The start of the messages D1 gives when it sheds load ("D1 DB is overloaded. Requests queued for
 * too long." and "... Too many resources consumed within a 10 second window.").
 */
const OVERLOADED = "D1 DB is overloaded";

/** Attempts in all, the first included. */
const MAX_ATTEMPTS = 4;

/**
 * Waits before the 2nd to 4th attempt; each is stretched by up to half again so retries spread
 * out. D1 counts its limit over a 10-second window, so retries packed into a second only add to
 * the same window; these reach across most of it and, at 5.5 to 8.3 seconds in all, still end
 * well inside a 15-second client timeout.
 */
const BACKOFF_MS = [500, 1_500, 3_500];

/** Whether a text (an error message, or a whole logged report) mentions the overload. */
export function mentionsOverload(text: string): boolean {
  return text.includes(OVERLOADED);
}

function isOverloaded(error: unknown): boolean {
  return error instanceof Error && mentionsOverload(error.message);
}

type Sleep = (ms: number) => Promise<void>;

const sleep: Sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs `run`, and runs it again with waits in between while it fails with the overload. */
export async function retryOnOverload<T>(
  run: () => Promise<T>,
  wait: Sleep = sleep,
  random: () => number = Math.random,
): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await run();
    } catch (error) {
      if (attempt >= MAX_ATTEMPTS || !isOverloaded(error)) throw error;
      const base = BACKOFF_MS[attempt - 1] ?? BACKOFF_MS[BACKOFF_MS.length - 1] ?? 0;
      await wait(base * (1 + random() / 2));
    }
  }
}
