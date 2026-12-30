import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, inject, it } from "vitest";
import { LOCALES } from "../../shared/registry/locales";
import { app } from "../src/index";

const send = async (query: string) => {
  const context = createExecutionContext();
  const request = new Request("http://localhost/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query }),
  });
  const res = await app.fetch(request, env, context);
  const body = await res.text();
  // The entry is stored after the response is sent; SELF would not wait for that.
  await waitOnExecutionContext(context);
  return { cacheStatus: res.headers.get("X-Cache"), body };
};

describe("the bundled dataset", () => {
  it("is the one data:build wrote, and the API answers from it", async () => {
    const { body } = await send(`{
      meta { dataVersion releasedAt }
      breed(slug: "shiba-inu", locale: JA) { name country { slug } }
    }`);
    expect(JSON.parse(body)).toEqual({
      data: {
        meta: { dataVersion: inject("dataset").version, releasedAt: inject("dataset").builtAt },
        breed: { name: "柴犬", country: { slug: "japan" } },
      },
    });
  });
});

describe("response cache", () => {
  it("answers a repeated identical query from the cache with the same body", async () => {
    const query = "{ locales { code } }";
    const first = await send(query);
    const second = await send(query);

    expect(first.cacheStatus).toBe("MISS");
    expect(JSON.parse(first.body)).toEqual({
      data: { locales: LOCALES.map(({ enumName }) => ({ code: enumName })) },
    });
    expect(second).toEqual({ cacheStatus: "HIT", body: first.body });
  });
});
