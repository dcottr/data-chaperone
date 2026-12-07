# Chaperone

Chaperone lets you give a third-party tool access to your Google Calendar data while you decide, rule by rule, what it can see and change. You run it yourself, and the tool connects to it instead of to Google.

> **Status:** proof of concept. This README describes the design. A working demo with a simulated Google Calendar, Chaperone itself and a sample integrator is in progress. Today only Google Calendar is in scope.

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

That runs against the **principle of least privilege**: a system should get only the access its job needs, and nothing more. Zynq needs a narrow slice of the calendar data, but Google's options make Hooli grant all of it. So the security review becomes about trust, and you have to accept the vendor's word that it only uses the slice it needs.

## What Chaperone changes

Chaperone is a small service you deploy and own. It holds the Google credential, and the vendor never gets one. Least privilege is enforced in your own infrastructure, rather than left to the vendor's discipline.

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

    google["Google Calendar API<br/><i>full Workspace data</i>"]

    vendor -- request --> proxy
    proxy -- filtered response --> vendor
    proxy -- "allowed requests,<br/>Hooli's credential" --> google
    google -- raw response --> proxy
```

1. **You keep the delegated credential.** The domain-wide delegation grant goes to *your* Chaperone service account, not to the vendor.
2. **The vendor gets a Chaperone key.** Chaperone issues the vendor a key file in the same format as a Google service-account key. It works only against Chaperone and can be suspended at any time.
3. **The vendor changes only where it points.** Chaperone serves the same endpoints, request formats and response formats as the Google Calendar API. The vendor swaps `googleapis.com` for `chaperone.hooli.com` and loads the new key. No other code changes.
4. **Every request passes through your policy** before it reaches Google, and every response passes through it again before it reaches the vendor.

## What you can control

Policies are made of **rules** that you build in the admin UI, plus optional **hooks** written in TypeScript for anything rules can't express. Both see the full request: which vendor, which user it is acting as, which operation, which calendar, and the events involved.

Rules combine conditions with AND / OR / NOT and then take one action:

| Action | What it does | Example |
| ------ | ------------ | ------- |
| **Deny** | Reject the request with a 403 | Refuse to act as `ceo@hooli.com` at all |
| **Drop** | Remove an event from the response as if it didn't exist | Hide every event organized by the leadership team |
| **Transform** | Keep, remove, overwrite or pseudonymize fields | Rename every event to "Busy" and strip descriptions, attendees and video links |
| **Allow** | Let the request through untouched and stop checking | Room calendars are always fully visible |

A transform can start from an **allowlist** ("keep only `id`, `start`, `end`, `location` and room attendees"). That's least privilege applied field by field. If Google adds a new field to events next year, the vendor doesn't get it until you add it to the list.

Rules apply to writes too. For example, you could let Zynq add or remove a room on an event while refusing changes to the time, title or guest list.

Here is a rule that hides any event where a leadership-team member is an attendee:

```json
{
  "phase": "event",
  "condition": {
    "path": "event.attendees[*].email",
    "op": "in",
    "value": ["ceo@hooli.com", "cfo@hooli.com", "gc@hooli.com"]
  },
  "action": { "type": "drop" }
}
```

The same rule applies no matter how the vendor asks: listing events, fetching one event by ID, or syncing changes. Hidden events stay hidden everywhere.

## What the vendor sees when something is blocked

Blocked requests fail in the same format Google uses for errors, so the vendor's existing error handling keeps working. Chaperone adds enough detail for both sides to debug:

```json
{
  "error": {
    "code": 403,
    "message": "Blocked by Hooli policy: calendars of the leadership team are not shared.",
    "errors": [
      {
        "domain": "chaperone",
        "reason": "policyDenied",
        "rule": "hide-leadership",
        "traceId": "01JE9Q4B7K3M2X8V5N6R0T1Y2Z"
      }
    ]
  }
}
```

Responses that were allowed but changed carry an `X-Chaperone-Trace` header. When the vendor asks "why is this event missing?", you can look up exactly which rule removed it.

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

**What's supported?** Google Calendar only, starting with listing events and growing from there. Other Google APIs and Microsoft 365 follow the same pattern but aren't planned yet.
