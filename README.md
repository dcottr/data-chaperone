# Chaperone

A policy middleware for third-party access to Google Workspace data, starting with Google Calendar.

Today a company that wants a third-party tool (a room-booking app, an AI assistant) to work across calendars has to grant broad access, often domain-wide delegation. Google gives no way to say "only in-office staff" or "never the execs' calendars". Chaperone sits between the third party and Google, and the company owns and runs it:

```
third party  ──►  chaperone.hooli.com  ──►  googleapis.com
(e.g. Zynq)       policy hooks, audit       Hooli's own credential
```

- **Drop-in compatible.** Chaperone serves the same endpoints as Google, so the third party changes only its API root and key file. Its code stays the same.
- **The company keeps the powerful credential.** The third party gets a Chaperone-issued key in Google's service-account format. It never holds a Google credential.
- **Every call goes through policy hooks.** Hooks can deny a call, drop events, or rewrite fields, for both reads and writes. The built-in `rules` hook runs the rules admins build in the UI, which combine AND/OR/NOT conditions with allow, deny, drop or transform actions. Custom hooks are TypeScript in this repo.
- **Clear failures.** Denials return 403 in Google's own error format, with a trace ID and the reason, so a missing event can always be explained.

> **Status:** proof of concept. So far this is the scaffold plus the data model ([PR #1](https://github.com/dcottr/data-chaperone/pull/1)). The proxy, the fake Google and the demo UI aren't built yet.

## The demo

Three separate apps, each deployed as its own Vercel project on its own domain, so the domain swap in the demo is real:

| System | What it is |
| ------ | ---------- |
| **Fake Google** | Calendar v3 and the OAuth token endpoint, with a control panel for seeded calendars, rooms, events and failure toggles |
| **Chaperone** | The proxy, plus an admin dashboard for rules, hooks, traces, call volumes, cache and alerts |
| **Third party** | A sample integrator (seeded as "Zynq") that calls Calendar through Chaperone or directly, for comparison |

The first endpoint to be supported is `events.list`.

## Code layout

One repo, three independent apps. They share no code and no tables, and talk to each other only over HTTP, like the real systems would:

```
apps/google/       fake Google: Calendar v3, OAuth token endpoint, control panel
apps/chaperone/    the middleware: proxy, hooks, rules, admin dashboard
  src/server/chaperone/rule-types.ts   condition / action shapes for UI rules
  src/server/chaperone/cache.ts        in-memory placeholder cache (TODO: Redis/KV)
apps/thirdparty/   sample integrator (seeded as "Zynq")
```

Each app has its own `src/server/db/schema/`, its own `drizzle/` migrations and its own `DATABASE_URL`.

Request traces go to a log store through a trace sink, not to Postgres. Only alert state lives in the database.

## Stack

Next.js (App Router, rendered in the browser) with tRPC, Drizzle and Tailwind, deployed on Vercel. Postgres is on Neon.

## Development

```bash
pnpm install
```

Copy `.env.example` to `.env` in each app under `apps/`, then run all three (Chaperone on :3000, Google on :3001, third party on :3002):

```bash
pnpm dev
```

`DATABASE_URL` is optional until a page needs the database.

- `pnpm check`: lint and typecheck every app
- `pnpm db:generate` inside an app: generate a migration after changing its schema. Commit the result.
- `pnpm db:migrate` inside an app: apply its migrations

## Deployment

Each app is its own Vercel project, with its root directory set to its folder:

| App | Vercel project | Production |
| --- | -------------- | ---------- |
| Chaperone | `data-chaperone` | https://data-chaperone.vercel.app |
| Fake Google | `data-chaperone-google` | https://data-chaperone-google.vercel.app |
| Third party | `data-chaperone-thirdparty` | https://data-chaperone-thirdparty.vercel.app |

- Merging to `main` deploys all three to production, and every branch gets previews.
- Planned, not wired up yet: migrations applied during the Vercel build, and Neon database branches for previews only.
