import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

import { env } from "~/env";
import * as schema from "./schema";

const globalForDb = globalThis as unknown as {
  conn: postgres.Sql | undefined;
};

function connect() {
  if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  const conn =
    globalForDb.conn ??
    postgres(env.DATABASE_URL, {
      // Neon's pooler (PgBouncer, transaction mode) can't keep prepared statements.
      prepare: false,
    });
  if (env.NODE_ENV !== "production") globalForDb.conn = conn;
  return drizzle(conn, { schema, casing: "snake_case" });
}

let instance: ReturnType<typeof connect> | undefined;
export const getDb = () => (instance ??= connect());
