import { serve } from "@hono/node-server";
import type { PrismaClient } from "@prisma/client";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ABUSIVE_DOCUMENTS } from "../../shared/http/__tests__/abusiveDocuments";
import { GRAPHQL_MAX_BODY_BYTES } from "../../shared/http/graphqlServer";
import { EXECUTION_DEADLINE_MS } from "../../shared/http/responseBudget";
import { createTestDatabase, REAL_DATA } from "../../shared/schema/__tests__/testDatabase";
import { createApp } from "../app";

const app = createApp({} as PrismaClient);

const post = (body: string, headers: Record<string, string> = {}) =>
  app.request("/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body,
  });

/** A syntactically valid request body of exactly `bytes` bytes. */
const bodyOfSize = (bytes: number): string => {
  const shell = JSON.stringify({
    query: "{ __typename }",
    variables: { pad: "" },
  });
  return shell.replace('"pad":""', `"pad":"${"x".repeat(bytes - shell.length)}"`);
};

describe("Node GraphQL app", () => {
  it("answers the health check without touching the database", async () => {
    const res = await app.request("/health");
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it("answers an unknown path with a JSON 404 like the other HTTP errors", async () => {
    const res = await app.request("/graphq1");
    expect(res.status).toBe(404);
    expect(await res.json()).toEqual({ error: "Not Found" });
  });

  it("answers CORS preflight requests", async () => {
    const res = await app.request("/graphql", {
      method: "OPTIONS",
      headers: {
        Origin: "https://example.com",
        "Access-Control-Request-Method": "POST",
        "Access-Control-Request-Headers": "content-type",
      },
    });
    expect(res.status).toBe(204);
    expect(res.headers.get("Access-Control-Allow-Origin")).toBe("*");
    expect(res.headers.get("Access-Control-Allow-Methods")).toContain("POST");
  });

  it("rejects a body over the limit with 413 before running it", async () => {
    // Request does not add Content-Length by itself, as a real HTTP client would.
    const bytes = GRAPHQL_MAX_BODY_BYTES + 1;
    const res = await post(bodyOfSize(bytes), { "Content-Length": String(bytes) });
    expect(res.status).toBe(413);
  });

  it("rejects an oversized chunked body without Content-Length", async () => {
    const big = new TextEncoder().encode(bodyOfSize(GRAPHQL_MAX_BODY_BYTES * 2));
    const res = await app.request("/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: new ReadableStream({
        start(controller) {
          controller.enqueue(big);
          controller.close();
        },
      }),
      duplex: "half",
    } as RequestInit);
    expect(res.status).toBe(413);
  });

  it("accepts a body at the limit", async () => {
    const res = await post(bodyOfSize(GRAPHQL_MAX_BODY_BYTES));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ data: { __typename: "Query" } });
  });

  it("rejects documents over the operation limits with a readable error", async () => {
    const aliases = Array.from({ length: 200 }, (_, i) => `a${i}: __typename`).join(" ");
    const res = await post(JSON.stringify({ query: `{ ${aliases} }` }));
    const json = (await res.json()) as {
      errors: { message: string; extensions?: { code?: string } }[];
    };
    expect(json.errors[0]?.message).toMatch(/aliases/);
    expect(json.errors[0]?.extensions?.code).toBe("OPERATION_TOO_LARGE");
  });

  // The app's Prisma client is empty here, so a document that ran would fail differently.
  it("rejects a document over the cost limit before it runs", async () => {
    const query = `query ($size: Int) { ${Array.from(
      { length: 20 },
      (_, i) => `a${i}: breeds(first: $size) { nodes { size { breedIds } } }`,
    ).join(" ")} }`;
    const res = await post(JSON.stringify({ query, variables: { size: 2000 } }));
    const json = (await res.json()) as {
      errors: { message: string; extensions?: { code?: string } }[];
    };
    expect(json.errors[0]?.message).toMatch(/cost/);
    expect(json.errors[0]?.extensions?.code).toBe("OPERATION_TOO_LARGE");
  });

  it("stops a document whose response would pass the size budget, on the data in data/", async () => {
    const database = createTestDatabase({ dataRoot: REAL_DATA });
    try {
      const res = await createApp(database.prisma).request("/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          query: ABUSIVE_DOCUMENTS["the texts of every breed of every color, in two languages"],
        }),
      });
      const json = (await res.json()) as { data?: unknown; errors: { message: string }[] };
      expect(json.data).toBeUndefined();
      expect(json.errors).toHaveLength(1);
      expect(json.errors[0]?.message).toMatch(/larger than/);
    } finally {
      await database.close();
    }
    // Loading every breed into a database of its own takes seconds while other suites run.
  }, 30_000);

  it("rejects a query deeper than the depth limit without a 5xx", async () => {
    // The innermost field sits at depth 8 (top-level fields are depth 0). The rule counts the
    // document's nesting, so fields the schema lacks still show it.
    const res = await post(
      JSON.stringify({ query: "{ meta { a { b { c { d { e { f { g { h } } } } } } } } }" }),
    );
    expect(res.status).toBeLessThan(500);
    const json = (await res.json()) as { errors: { message: string }[] };
    expect(json.errors.map((error) => error.message)).toContainEqual(
      expect.stringMatching(/exceeds maximum operation depth/),
    );
  });
});

describe("database failures", () => {
  it("answer with a masked error that is not cached", async () => {
    const failing = createApp({
      $queryRawUnsafe: () => undefined,
      $transaction: () => Promise.reject(new Error("D1 down")),
    } as unknown as PrismaClient);
    const send = () =>
      failing.request("/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "{ meta { dataVersion } }" }),
      });
    const first = await send();
    const json = (await first.json()) as {
      data: unknown;
      errors: { message: string }[];
    };
    expect(json.data).toBeNull();
    expect(json.errors[0]?.message).toBe("Unexpected error.");
    expect((await send()).headers.get("X-Cache")).not.toBe("HIT");
  });
});

describe("a slow load of the data", () => {
  afterEach(() => vi.restoreAllMocks());

  it("does not count against the execution deadline", async () => {
    const database = createTestDatabase();
    // A load that outlasts the deadline, as D1's overload retries can.
    let clock = 0;
    vi.spyOn(Date, "now").mockImplementation(() => clock);
    const slow = {
      $queryRawUnsafe: (sql: string) => database.prisma.$queryRawUnsafe(sql),
      $transaction: async (reads: Parameters<PrismaClient["$transaction"]>[0]) => {
        clock += EXECUTION_DEADLINE_MS + 1_000;
        return database.prisma.$transaction(reads as never);
      },
    } as unknown as PrismaClient;
    try {
      const res = await createApp(slow).request("/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: '{ breed(slug: "shiba-inu") { slug } }' }),
      });
      expect(await res.json()).toEqual({ data: { breed: { slug: "shiba-inu" } } });
    } finally {
      await database.close();
    }
  });
});

describe("over HTTP", () => {
  // @hono/node-server swaps in its own Response, which app.request() never shows.
  let server: ReturnType<typeof serve> | undefined;
  afterEach(() => {
    server?.close();
    server = undefined;
  });
  const listen = () =>
    new Promise<string>((resolve) => {
      server = serve({ fetch: createApp({} as PrismaClient).fetch, port: 0 }, (info) =>
        resolve(`http://127.0.0.1:${info.port}/graphql`),
      );
    });

  it("keeps the CORS header on both cache misses and hits", async () => {
    const url = await listen();
    const send = () =>
      fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: "https://example.com" },
        body: JSON.stringify({ query: "{ __typename }" }),
      });

    const miss = await send();
    expect(miss.headers.get("X-Cache")).toBe("MISS");
    expect(miss.headers.get("Access-Control-Allow-Origin")).toBe("*");

    const hit = await send();
    expect(hit.headers.get("X-Cache")).toBe("HIT");
    expect(hit.headers.get("Access-Control-Allow-Origin")).toBe("*");
  });
});
