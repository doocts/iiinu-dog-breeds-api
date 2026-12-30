import { type CloudflareOptions, captureConsoleIntegration } from "@sentry/cloudflare";

/** The Worker bindings (variables and secrets) the error reporting reads. All are optional. */
export type MonitoringBindings = {
  /** Sentry DSN. Without it nothing is sent, which is the case for local development and forks. */
  SENTRY_DSN?: string;
  /** The Sentry environment, such as "production" or "staging". */
  SENTRY_ENVIRONMENT?: string;
  /** The deployed commit, set by scripts/deploy.ts; matches the source maps uploaded for it. */
  SENTRY_RELEASE?: string;
};

/**
 * Sentry options for the Worker: errors only, no tracing and no personal data. The app catches
 * its own failures and logs them with console.error (see createGraphqlApp), so those lines are what
 * gets sent. Of the request, only the method, the path and the User-Agent are kept.
 */
export function sentryOptions(bindings: MonitoringBindings): CloudflareOptions {
  const dsn = bindings.SENTRY_DSN || undefined;
  return {
    dsn,
    enabled: dsn !== undefined,
    environment: bindings.SENTRY_ENVIRONMENT || "production",
    release: bindings.SENTRY_RELEASE || undefined,
    tracesSampleRate: 0,
    dataCollection: {
      userInfo: false,
      cookies: false,
      httpHeaders: { request: { allow: ["User-Agent"] }, response: false },
      httpBodies: [],
      urlQueryParams: false,
    },
    integrations: [captureConsoleIntegration({ levels: ["error"] })],
    // GraphQL Yoga logs a failed field's error with the error thrown inside it; at the default
    // depth of 3 that inner error is cut to its name and its message is lost.
    normalizeDepth: 5,
    // A caller that hangs up before the answer (a page left, a server render that dropped a
    // prefetch) is not a fault of the API, and at real traffic it buries the errors that are.
    ignoreErrors: [CLIENT_DISCONNECTED],
    // Breadcrumbs would carry every console line and every request the Worker made.
    beforeBreadcrumb: () => null,
  };
}

/** The message workerd gives a request whose caller has gone away. */
const CLIENT_DISCONNECTED = /The client has disconnected/;
