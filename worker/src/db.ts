import type { ReadTables } from "../../shared/schema/snapshot";
import { retryOnOverload } from "./d1Retry";

/**
 * The snapshot's read on D1: every statement in one batch, which D1 runs as one transaction, so
 * all tables come from the same state of the database. It goes through a session, so it is
 * answered by the nearest read replica when read replication is on (and by the primary when it
 * is off); the API never writes, so no bookmark has to carry over. A batch that hits a briefly
 * overloaded database is sent again (d1Retry.ts).
 */
export const d1ReadTables =
  (db: D1Database): ReadTables =>
  (statements) =>
    retryOnOverload(async () => {
      const session = db.withSession("first-unconstrained");
      const results = await session.batch(statements.map((sql) => session.prepare(sql)));
      return results.map((result) => result.results as Record<string, unknown>[]);
    });
