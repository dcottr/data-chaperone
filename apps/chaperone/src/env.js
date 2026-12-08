import { createEnv } from "@t3-oss/env-nextjs";
import { z } from "zod";

export const env = createEnv({
  /**
   * Specify your server-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars.
   */
  server: {
    DATABASE_URL: z.string().url().optional(),
    /**
     * Root of the Google API Chaperone forwards to (the fake Google in the
     * demo). May contain `{region}`, filled from GOOGLE_REGION, so each
     * instance can talk to its nearest Google region.
     */
    GOOGLE_URL: z.string().default("http://localhost:3001"),
    /** Google region this instance uses, e.g. `us-east1`. */
    GOOGLE_REGION: z.string().optional(),
    /** Name of this Chaperone instance, shown in traces (e.g. `hooli-us-east`). */
    CHAPERONE_INSTANCE: z.string().optional(),
    /** Hooli's delegated Google service-account key file, as JSON. */
    CHAPERONE_UPSTREAM_KEY: z.string().optional(),
    /** Local alternative to CHAPERONE_UPSTREAM_KEY: a path to the key file. */
    CHAPERONE_UPSTREAM_KEY_FILE: z.string().optional(),
    /** Signs admin session cookies and keys pseudonyms. */
    SESSION_SECRET: z.string().min(16).optional(),
    /** Where the demo's third-party app lives, for links from the dashboard. */
    THIRDPARTY_URL: z.string().url().optional(),
    /** "off" disables the demo reset endpoints. */
    DEMO_RESET: z.enum(["on", "off"]).default("on"),
    /** Bearer token for `GET /metrics`. Unset leaves the endpoint open. */
    METRICS_TOKEN: z.string().min(16).optional(),
    NODE_ENV: z
      .enum(["development", "test", "production"])
      .default("development"),
  },

  /**
   * Specify your client-side environment variables schema here. This way you can ensure the app
   * isn't built with invalid env vars. To expose them to the client, prefix them with
   * `NEXT_PUBLIC_`.
   */
  client: {
    /** "off" hides the demo-controls overlay. */
    NEXT_PUBLIC_DEMO_OVERLAY: z.enum(["on", "off"]).default("on"),
  },

  /**
   * You can't destruct `process.env` as a regular object in the Next.js edge runtimes (e.g.
   * middlewares) or client-side so we need to destruct manually.
   */
  runtimeEnv: {
    DATABASE_URL: process.env.DATABASE_URL,
    GOOGLE_URL: process.env.GOOGLE_URL,
    GOOGLE_REGION: process.env.GOOGLE_REGION,
    CHAPERONE_INSTANCE: process.env.CHAPERONE_INSTANCE,
    CHAPERONE_UPSTREAM_KEY: process.env.CHAPERONE_UPSTREAM_KEY,
    CHAPERONE_UPSTREAM_KEY_FILE: process.env.CHAPERONE_UPSTREAM_KEY_FILE,
    SESSION_SECRET: process.env.SESSION_SECRET,
    THIRDPARTY_URL: process.env.THIRDPARTY_URL,
    DEMO_RESET: process.env.DEMO_RESET,
    METRICS_TOKEN: process.env.METRICS_TOKEN,
    NEXT_PUBLIC_DEMO_OVERLAY: process.env.NEXT_PUBLIC_DEMO_OVERLAY,
    NODE_ENV: process.env.NODE_ENV,
    // NEXT_PUBLIC_CLIENTVAR: process.env.NEXT_PUBLIC_CLIENTVAR,
  },
  /**
   * Run `build` or `dev` with `SKIP_ENV_VALIDATION` to skip env validation. This is especially
   * useful for Docker builds.
   */
  skipValidation: !!process.env.SKIP_ENV_VALIDATION,
  /**
   * Makes it so that empty strings are treated as undefined. `SOME_VAR: z.string()` and
   * `SOME_VAR=''` will throw an error.
   */
  emptyStringAsUndefined: true,
});
