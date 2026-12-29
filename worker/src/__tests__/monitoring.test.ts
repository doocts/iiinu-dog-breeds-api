import type { ErrorEvent } from "@sentry/cloudflare";
import { describe, expect, it } from "vitest";
import { D1_OVERLOADED_FINGERPRINT, groupOverloads, sentryOptions } from "../monitoring";

const OVERLOAD = "D1_ERROR: D1 DB is overloaded. Requests queued for too long.";

// The routes one overload is reported by: the failed batch, and each field that waited for it.
const REPORTS: Array<[string, ErrorEvent]> = [
  [
    "the error of the failed batch",
    { type: undefined, exception: { values: [{ type: "Error", value: OVERLOAD }] } },
  ],
  [
    "GraphQL Yoga's log of a failed field",
    {
      type: undefined,
      message: "Unexpected error. [object Object]",
      extra: {
        arguments: [
          "Unexpected error.",
          { name: "GraphQLError", path: ["breeds"], originalError: { message: OVERLOAD } },
        ],
      },
    },
  ],
];

describe("groupOverloads", () => {
  it.each(REPORTS)("puts %s under the one overload issue", (_route, event) => {
    expect(groupOverloads(event).fingerprint).toEqual(D1_OVERLOADED_FINGERPRINT);
  });

  it("leaves other errors to Sentry's own grouping", () => {
    const event: ErrorEvent = {
      type: undefined,
      exception: { values: [{ type: "Error", value: "D1_ERROR: no such table: Breed" }] },
    };
    expect(groupOverloads(event).fingerprint).toBeUndefined();
  });
});

describe("sentryOptions", () => {
  it("groups overloads in every event before it is sent", async () => {
    const event: ErrorEvent = { type: undefined, message: OVERLOAD };
    const sent = await sentryOptions({}).beforeSend?.(event, {});
    expect(sent?.fingerprint).toEqual(D1_OVERLOADED_FINGERPRINT);
  });
});
