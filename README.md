# Chaperone

Chaperone lets you give a third-party tool access to your Google Workspace data while you keep full control. You decide, rule by rule, what the tool can see and change. Alerts and monitoring show you what it pulls and does. You run Chaperone yourself, and the tool connects to it instead of to Google.

> **Status:** proof of concept. A working demo runs a simulated Google Workspace, Chaperone itself and a sample integrator (Zynq). Only Google Calendar's `events.list` is implemented so far. Developer notes are at the end of this file.

## The problem

Say Hooli wants to use Zynq, a room-booking tool. To manage rooms without someone clicking through every booking, Zynq needs to:

- read room calendars and see who booked what
- check whether attendees are in the office
- free up a room when a meeting is a no-show
- book a room on someone's behalf

Google Workspace offers one practical way to grant that: **domain-wide delegation** with a Calendar scope. That grant is all or nothing. Zynq could read and write every calendar of every user, including executives, HR and legal. That covers every event title, description, attendee list and video link. Google has no option for:

- only employees who work in the office
- never the CEO's or the board's calendars
- free/busy and rooms only, never meeting titles or descriptions
- room resources may be changed, people's events may not

So the security review becomes about trust: you have to accept the vendor's word that it only uses the slice it needs.

## What Chaperone changes

Chaperone lets you actually follow the **principle of least privilege**. The vendor gets access only to the data you decide it should have, for the use cases your company wants. Chaperone is a small service you deploy and own. It holds the Google credential, and the vendor never gets one.

```mermaid
flowchart LR
    vendor["Zynq backend<br/><i>swaps base URL only</i>"]

    subgraph hooli["Hooli's infrastructure"]
        direction TB
        proxy["chaperone.hooli.com<br/><i>same endpoints as Google</i>"]
        rules["Policy rules<br/><i>deny / drop / transform</i>"]
        audit["Audit log<br/><i>every call</i>"]
        admin["Hooli IT admin<br/><i>edits the rules</i>"]
        proxy --> rules
        proxy --> audit
        admin --> rules
    end

    google["Google Workspace APIs<br/><i>full Workspace data</i>"]

    vendor -- request --> proxy
    proxy -- filtered response --> vendor
    proxy -- "allowed requests,<br/>Hooli's credential" --> google
    google -- raw response --> proxy
```

1. **You keep the delegated credential.** The domain-wide delegation grant goes to _your_ Chaperone service account, not to the vendor.
2. **The vendor gets a Chaperone key.** Chaperone issues the vendor a key file in the same format as a Google service-account key. It works only against Chaperone and can be suspended at any time.
3. **The vendor changes only where it points.** Chaperone serves the same endpoints, request formats and response formats as Google's APIs (Calendar today). The vendor swaps `googleapis.com` for `chaperone.hooli.com` and loads the new key. No other code changes.
4. **Every request passes through your policy** before it reaches Google, and every response passes through it again before it reaches the vendor.

## What you can control

TBD. The rule and hook model is still being worked out in the demo.

## What the vendor sees when something is blocked

TBD.

## What you can see

Chaperone records every call: who made it, as which user, which operation, what was allowed, removed or redacted, and how long it took. The admin dashboard shows:

- call volume per endpoint and per vendor
- what was denied, dropped or transformed, and by which rule
- the step-by-step trace of any single request
- alerts for unusual activity, such as a sudden spike in calls, a jump in denied requests, or a vendor reading calendars it has never touched before

That makes the "prove you aren't pulling sensitive data" conversation concrete: the answer is a log you control, not a vendor's promise.

## Questions you'll probably ask

**Who owns it?** You do. It runs in your infrastructure (Vercel, AWS or on-premises), and the vendor never has access to it. Packaging as a Docker image is planned.

**Can the vendor go around it?** Not if the vendor holds no Google credential of its own. Chaperone only helps if the domain-wide delegation grant goes to Chaperone's service account and not to the vendor's.

**Doesn't Chaperone become the sensitive part?** Yes. It holds the broad credential, so it deserves the same care as any system with admin access: run it where you run other internal services, and limit who can change its policy. The difference is that this system is yours, you can read its code, and it keeps no copy of calendar content beyond a short-lived cache.

**What happens if Chaperone is down?** Requests fail. It never falls back to giving the vendor direct access.

**What happens when we change a rule?** You publish a new policy version when you're ready. Publishing tells the vendor to re-sync from scratch through Google's own mechanism, so events that a new rule hides don't linger in the vendor's copy, and newly visible ones show up.

**Does it slow things down?** It adds one network hop and the time to evaluate your rules. Push notifications (Google telling the vendor that a calendar changed) also go through Chaperone, so events you've hidden don't even trigger a notification.

**What's supported?** Google Calendar so far, starting with listing events. The design covers Google Workspace APIs generally; Microsoft 365 follows the same pattern but isn't planned yet.

---

## For developers

### The demo

Three separate apps, each deployed as its own Vercel project on its own domain, so the domain swap in the demo is real:

| System          | What it is                                                                                                             |
| --------------- | ---------------------------------------------------------------------------------------------------------------------- |
| **Fake Google** | Calendar v3 and the OAuth token endpoint, with a control panel for seeded calendars, rooms, events and failure toggles |
| **Chaperone**   | The proxy, plus an admin dashboard for rules, hooks, traces, call volumes, cache and alerts                            |
| **Third party** | A sample integrator (seeded as "Zynq") that calls Calendar only through Chaperone; it never holds a Google credential  |

Supported so far: `events.list` (REST and MCP). Other operations, batch requests and risky parameters (`q`, `fields`, `maxAttendees`) are refused until each is handled.

A **DEMO** overlay in the bottom-right of every app resets all three to the seeded demo (keys and logins are kept), so a presenter can run scenarios back to back. `DEMO_RESET=off` / `NEXT_PUBLIC_DEMO_OVERLAY=off` turn it off.

### MCP server

Chaperone is also an [MCP](https://modelcontextprotocol.io) server at `POST /mcp` (Streamable HTTP, JSON responses) for managing Chaperone itself: an admin can ask Claude to review, add or switch off rules instead of clicking through the Rules page. It doesn't serve calendar data; that stays on the Google-compatible REST API.

**Connect:** sign in to the dashboard, click **Add MCP** in the header, and copy the `claude mcp add` command (or the `.mcp.json` block). The token acts as the signed-in admin and lasts 24 hours. It belongs to a built-in "Claude (MCP)" client whose private key is thrown away, so `/token` can never issue one. `/mcp` accepts only these tokens, which means Zynq's calendar token is refused. Suspend "Claude (MCP)" on the Clients page to cut off every pasted token. A demo reset removes the client, so get a new command after one.

**Tools:** `list_policy`, `save_rule`, `delete_rule` and `save_hook`, built on the same code as the Rules page (`policy-admin.ts`).

- `save_rule` and `save_hook` change only the fields given: `{id, enabled: false}` switches a rule off.
- Hooks are built in, so they can be switched on or off and configured but not added.
- Every change raises an alert saying who changed what.

**Rules apply to the agent too:** each call first runs the request-phase rules as `op.name` = `policy.read`, `rules.save`, `rules.delete` or `hooks.save`, with `op.channel = mcp`. The seed ships two examples, both off:

- "Agents can't change rules over MCP": agents can still read the policy but not change it, including switching that rule off.
- "Block MCP for now": refuses every MCP call.

**Monitoring:** every MCP message is a trace (`mcp.initialize`, `mcp.tools/list`, `mcp.tools/call:save_rule`, …) with an MCP badge. These traces feed the dashboard, rules and the "new endpoint" alerts.

**Discovery:** `GET /.well-known/mcp/server-card.json` is public. It describes the endpoint, the auth and the tools, and fetching it is traced as `mcp.server-card`.

### Code layout

One repo, three independent apps. They share no code and no tables, and talk to each other only over HTTP, like the real systems would:

```
apps/google/       fake Google: Calendar v3, OAuth token endpoint, control panel
apps/chaperone/    the middleware: proxy, hooks, rules, admin dashboard
  src/server/chaperone/rule-types.ts   condition / action shapes for UI rules
  src/server/chaperone/cache.ts        in-memory placeholder cache (TODO: Redis/KV)
apps/thirdparty/   sample integrator (seeded as "Zynq")
```

Each app has its own `src/server/db/schema/`, its own `drizzle/` migrations and its own `DATABASE_URL`.

Request traces are kept in memory per instance and printed as JSON log lines; they move to a log store later and never go to Postgres. Only alert and endpoint-usage metadata lives in the database. Prometheus metrics are at `GET /metrics` (optional `METRICS_TOKEN`), with example alert rules in `apps/chaperone/ops/prometheus/`.

### Stack

Next.js (App Router, rendered in the browser) with tRPC, Drizzle and Tailwind, deployed on Vercel. Postgres is on Neon.

### Development

```bash
pnpm install
```

Copy `.env.example` to `.env` in each app under `apps/`, then run all three (Chaperone on :3000, Google on :3001, third party on :3002):

```bash
pnpm dev
```

`DATABASE_URL` is optional until a page needs the database.

- `pnpm check`: lint and typecheck every app
- `pnpm test`: unit and seed-policy tests (`pnpm --dir apps/chaperone test:e2e` runs the leak probe against the running apps)
- `pnpm db:seed` inside an app: reset it to the demo data with new keys (Chaperone's writes `.seed-keys/zynq.json`, Google's writes `.seed-keys/chaperone.json`)
- `pnpm db:generate` inside an app: generate a migration after changing its schema. Commit the result.
- `pnpm db:migrate` inside an app: apply its migrations

### Deployment

Each app is its own Vercel project, with its root directory set to its folder:

| App         | Vercel project              | Production                                   |
| ----------- | --------------------------- | -------------------------------------------- |
| Chaperone   | `data-chaperone`            | https://data-chaperone.vercel.app            |
| Fake Google | `data-chaperone-google`     | https://data-chaperone-google.vercel.app     |
| Third party | `data-chaperone-thirdparty` | https://data-chaperone-thirdparty.vercel.app |

- Merging to `main` deploys all three to production, and every branch gets previews.
- Planned, not wired up yet: migrations applied during the Vercel build, and Neon database branches for previews only.
