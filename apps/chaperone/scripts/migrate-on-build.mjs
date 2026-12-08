// Applies Drizzle migrations during the Vercel build. Skipped when no database
// is configured (e.g. a local `pnpm build`), so builds never need a DB.
import { execSync } from "node:child_process";

if (!process.env.DATABASE_URL && !process.env.DATABASE_URL_UNPOOLED) {
  console.log("migrate-on-build: no DATABASE_URL, skipping migrations");
} else {
  execSync("drizzle-kit migrate", { stdio: "inherit" });
}
