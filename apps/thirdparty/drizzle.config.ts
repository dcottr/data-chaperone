import { type Config } from "drizzle-kit";

import { env } from "~/env";

export default {
  schema: "./src/server/db/schema/index.ts",
  dialect: "postgresql",
  casing: "snake_case",
  migrations: { table: "__drizzle_migrations_thirdparty" },
  dbCredentials: {
    url: env.DATABASE_URL ?? "",
  },
} satisfies Config;
