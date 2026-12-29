import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
import { LOCALES } from "../../shared/registry/locales";
import { app } from "../src/index";

describe("response cache", () => {
  it("answers a repeated identical query from the cache with the same body", async () => {
    const send = async () => {
      const context = createExecutionContext();
      const request = new Request("http://localhost/graphql", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ query: "{ locales { code } meta { dataVersion } }" }),
      });
      const res = await app.fetch(request, env, context);
      const body = await res.text();
      // The entry is stored after the response is sent; SELF would not wait for that.
      await waitOnExecutionContext(context);
      return { cacheStatus: res.headers.get("X-Cache"), body };
    };

    const first = await send();
    const second = await send();

    expect(first.cacheStatus).toBe("MISS");
    expect(JSON.parse(first.body)).toEqual({
      data: {
        locales: LOCALES.map(({ enumName }) => ({ code: enumName })),
        meta: { dataVersion: "0123abcd" },
      },
    });
    expect(second).toEqual({ cacheStatus: "HIT", body: first.body });
  });
});

describe("attributes", () => {
  /** The SQL each request sent to D1, by request. */
  const sent: string[][] = [];
  const recordingDb = {
    withSession: (constraint: D1SessionConstraint) => {
      const session = env.DB.withSession(constraint);
      const statements: string[] = [];
      sent.push(statements);
      return {
        prepare: (sql: string) => {
          statements.push(sql);
          return session.prepare(sql);
        },
        batch: (batch: D1PreparedStatement[]) => session.batch(batch),
      };
    },
  } as unknown as D1Database;

  const post = async (query: string) => {
    const context = createExecutionContext();
    const request = new Request("http://localhost/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ query }),
    });
    // A data version of its own, so that this isolate loads a snapshot through recordingDb.
    const res = await app.fetch(
      request,
      { ...env, DB: recordingDb, CACHE_VERSION: "attributes-test" },
      context,
    );
    await waitOnExecutionContext(context);
    return res.json();
  };

  it("answers a second request from the snapshot the first loaded in the isolate, reading nothing", async () => {
    const first = await post(`{ color(slug: "black", locale: JA) { name hexCodes breedCount } }`);
    // A different document, so that the response cache does not answer it.
    const second = await post(`{ colors(locale: JA) { slug name breedCount } }`);

    expect(first).toEqual({
      data: { color: { name: "ブラック", hexCodes: ["#1f1c1b"], breedCount: 1 } },
    });
    expect(second).toEqual({
      data: {
        colors: [
          { slug: "unknown", name: "不明", breedCount: 0 },
          { slug: "red", name: "レッド", breedCount: 1 },
          { slug: "black", name: "ブラック", breedCount: 1 },
        ],
      },
    });
    const [firstSql = [], secondSql = []] = sent.slice(-2);
    expect(firstSql.some((sql) => sql.includes("BreedAttribute"))).toBe(true);
    expect(secondSql).toEqual([]);
  });

  it("finds a breed by a former slug on D1, with its recognitions and the club groups they name", async () => {
    expect(
      await post(`{
        breed(slug: "akita-inu", locale: JA) {
          slug
          recognitions { kennelClub { abbreviation } group { slug } status standardNumber }
        }
      }`),
    ).toEqual({
      data: {
        breed: {
          slug: "akita",
          recognitions: [
            {
              kennelClub: { abbreviation: "FCI" },
              group: null,
              status: "RECOGNIZED",
              standardNumber: "255",
            },
            {
              kennelClub: { abbreviation: "AKC" },
              group: { slug: "foundation-stock-service" },
              status: "FOUNDATION_STOCK",
              standardNumber: null,
            },
          ],
        },
      },
    });
  });
});

describe("breed list", () => {
  it("answers a searched, filtered page from D1, with the page's rows read for its slugs", async () => {
    const context = createExecutionContext();
    const request = new Request("http://localhost/graphql", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `{
          breeds(
            search: "シバ"
            filter: { countries: ["asia-continent"], sizes: ["small", "large"], isHumanReviewed: true }
            locale: JA
          ) {
            totalCount
            nodes {
              slug name isFallback updatedAt size { slug } colors { slug } diseases { slug }
              alternativeNames { name } images { view width } translatedLocales
              recognitions { status } translations(locales: [EN]) { name description isHumanReviewed }
            }
          }
        }`,
      }),
    });
    const res = await app.fetch(request, env, context);
    await waitOnExecutionContext(context);
    expect(await res.json()).toEqual({
      data: {
        breeds: {
          totalCount: 1,
          nodes: [
            {
              slug: "shiba-inu",
              name: "柴犬",
              isFallback: false,
              updatedAt: "2026-12-22",
              size: { slug: "small" },
              colors: [{ slug: "red" }, { slug: "black" }],
              diseases: [{ slug: "patellar-luxation" }],
              alternativeNames: [{ name: "しばけん" }],
              images: [
                { view: "SIDE", width: expect.any(Number) },
                { view: "FRONT", width: expect.any(Number) },
              ],
              translatedLocales: ["EN", "JA"],
              recognitions: [{ status: "RECOGNIZED" }],
              translations: [
                {
                  name: "Shiba Inu",
                  description: "The Shiba Inu is a small Japanese breed.",
                  isHumanReviewed: true,
                },
              ],
            },
          ],
        },
      },
    });
  });
});
