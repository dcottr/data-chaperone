import { jsonb, pgTable, text, uuid } from "drizzle-orm/pg-core";

/**
 * The simulated third-party integrator (the demo seeds one called "Zynq").
 *
 * How the integrator connects to a customer's Google data. The domain swap is
 * `apiRoot` + `keyFile` and nothing else: the integrator's code is identical
 * for both paths.
 *
 * Seeded with two rows, `Hooli (via Chaperone)` and `Hooli (direct)`, so the
 * same call can be shown through both paths side by side.
 */
export const thirdpartyConnection = pgTable("thirdparty_connection", {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  /** e.g. `https://…/chaperone/` vs `https://…/google/`. */
  apiRoot: text().notNull(),
  /** Service-account JSON in Google's format, incl. `private_key` and `token_uri`. */
  keyFile: jsonb().$type<Record<string, unknown>>().notNull(),
  /** Default user to impersonate in the demo. */
  actAs: text().notNull(),
});
