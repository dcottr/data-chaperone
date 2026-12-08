import assert from "node:assert/strict";
import { describe, test } from "node:test";

import { accessRole, eventFor, matchesQuery } from "~/server/google/access";

const user = (id: string) => ({ id, kind: "user" as const });
const room = {
  id: "c_1@resource.calendar.google.com",
  kind: "resource" as const,
};

// Regression: the fake Google hid every coworker's calendar, so "Peek at the
// CEO's calendar" could never succeed even with all of Chaperone's rules off.
describe("accessRole", () => {
  test("owners read their own calendar, case-insensitively", () => {
    assert.equal(
      accessRole(user("alice@hooli.com"), "Alice@Hooli.com"),
      "owner",
    );
  });
  test("coworkers read each other's calendars (domain sharing)", () => {
    assert.equal(
      accessRole(user("diane@hooli.com"), "alice@hooli.com"),
      "reader",
    );
  });
  test("anyone reads room calendars", () => {
    assert.equal(accessRole(room, "alice@hooli.com"), "reader");
  });
  test("other domains are invisible", () => {
    assert.equal(accessRole(user("eve@other.com"), "alice@hooli.com"), null);
  });
});

describe("eventFor", () => {
  const priv = {
    id: "e1",
    summary: "Secret",
    visibility: "private",
    start: { dateTime: "2026-12-08T10:00:00Z" },
    end: { dateTime: "2026-12-08T11:00:00Z" },
    attendees: [{ email: "bob@hooli.com" }],
  };
  test("a reader sees only when a private event is", () => {
    const seen = eventFor(priv, "reader");
    assert.equal(seen.summary, undefined);
    assert.equal(seen.attendees, undefined);
    assert.deepEqual(seen.start, priv.start);
  });
  test("the owner sees everything", () => {
    assert.equal(eventFor(priv, "owner").summary, "Secret");
  });
});

// Regression: `q` was ignored, so a keyword search returned every event.
describe("matchesQuery", () => {
  const e = {
    summary: "Project Nightingale: acquisition talks",
    description: "Board only",
    organizer: { email: "diane@hooli.com", displayName: "Diane Okafor" },
  };
  test("matches words in any searchable field, case-insensitively", () => {
    assert.equal(matchesQuery(e, "ACQUISITION"), true);
    assert.equal(matchesQuery(e, "okafor board"), true);
  });
  test("every word must match", () => {
    assert.equal(matchesQuery(e, "acquisition picnic"), false);
  });
  test("hidden fields of a private event don't match for a reader", () => {
    const hidden = eventFor({ ...e, visibility: "private" }, "reader");
    assert.equal(matchesQuery(hidden, "acquisition"), false);
  });
});
