import { createExecutionContext, env, waitOnExecutionContext } from "cloudflare:test";
import { describe, expect, it } from "vitest";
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
      data: { locales: [{ code: "EN" }, { code: "JA" }], meta: { dataVersion: "0123abcd" } },
    });
    expect(second).toEqual({ cacheStatus: "HIT", body: first.body });
  });
});
