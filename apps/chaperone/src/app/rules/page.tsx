"use client";

import { useMemo, useState } from "react";

import { Card } from "~/app/_components/shell";
import { api, type RouterOutputs } from "~/trpc/react";
import { Preview } from "./preview";

type Policy = RouterOutputs["policy"]["get"];
type Rule = Policy["rules"][number];

const PHASE_HELP = {
  token: "When a client asks for a token: can it act as this user at all?",
  request: "Before calling Google: is this operation allowed?",
  event: "On every event Google returns: keep, scrub, drop or notify.",
};

const TEMPLATES: {
  label: string;
  phase: Rule["phase"];
  condition: unknown;
  action: unknown;
}[] = [
  {
    label: "Allow, but notify when acting as someone",
    phase: "token",
    condition: { path: "actor.email", op: "eq", value: "someone@hooli.com" },
    action: { type: "notify", message: "Acting as someone@hooli.com" },
  },
  {
    label: "Hide a calendar (looks like it doesn't exist)",
    phase: "request",
    condition: {
      path: "op.calendarId",
      op: "in",
      value: ["someone@hooli.com"],
    },
    action: {
      type: "deny",
      reason: "Protected calendar",
      disclosure: "opaque",
    },
  },
  {
    label: "Pseudonymize attendees",
    phase: "event",
    condition: null,
    action: {
      type: "transform",
      ops: [
        { path: "attendees[*].email", op: "pseudonymize" },
        { path: "attendees[*].displayName", op: "remove" },
      ],
    },
  },
  {
    label: "Free/busy only for events mentioning a keyword",
    phase: "event",
    condition: { path: "event.summary", op: "contains", value: "interview" },
    action: {
      type: "transform",
      keep: ["kind", "etag", "id", "status", "start", "end"],
      ops: [{ path: "summary", op: "set", value: "Busy" }],
    },
  },
];

function until(d: Date | null | undefined) {
  if (!d) return "";
  const mins = Math.max(1, Math.round((d.getTime() - Date.now()) / 60_000));
  return `${mins} min left`;
}

export default function Rules() {
  const utils = api.useUtils();
  const policy = api.policy.get.useQuery(undefined, {
    refetchInterval: 10_000,
  });
  const [failure, setFailure] = useState<string | null>(null);
  const done = {
    onMutate: () => setFailure(null),
    onSuccess: () => utils.policy.invalidate(),
    onError: (e: { message: string }) => setFailure(e.message),
  };
  const toggle = api.policy.toggleRule.useMutation(done);
  const override = api.policy.overrideRule.useMutation(done);
  const pauseAll = api.policy.pauseAllRules.useMutation(done);
  const publish = api.policy.publish.useMutation(done);
  const saveHook = api.policy.saveHook.useMutation(done);
  const [editing, setEditing] = useState<Partial<Rule> | null>(null);
  const p = policy.data;

  const byPhase = useMemo(() => {
    const groups: Record<Rule["phase"], Rule[]> = {
      token: [],
      request: [],
      event: [],
    };
    for (const r of p?.rules ?? []) groups[r.phase].push(r);
    return groups;
  }, [p]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="text-lg font-semibold">Rules &amp; hooks</h1>
        <span className="text-sm text-stone-500">
          Policy version {p?.version ?? "—"}
        </span>
        <div className="ml-auto flex items-center gap-2 text-sm">
          {p?.rulesPausedUntil ? (
            <span className="rounded-md bg-amber-100 px-2 py-1 text-amber-900">
              All rules paused · {until(p.rulesPausedUntil)}{" "}
              <button
                className="underline"
                onClick={() => pauseAll.mutate({ minutes: null })}
              >
                Resume now
              </button>
            </span>
          ) : (
            <button
              className="rounded-md px-3 py-1.5 ring-1 ring-stone-300 hover:bg-white"
              onClick={() => pauseAll.mutate({ minutes: 15 })}
            >
              Pause all rules for 15 min
            </button>
          )}
          <button
            className="rounded-md px-3 py-1.5 ring-1 ring-stone-300 hover:bg-white"
            title="Bumps the policy version. Third parties will be forced to resync under the new policy (once sync tokens are supported)."
            onClick={() => publish.mutate()}
          >
            Publish new version
          </button>
          <button
            className="rounded-md bg-teal-700 px-3 py-1.5 text-white"
            onClick={() =>
              setEditing({
                phase: "event",
                enabled: true,
                priority: 100,
                condition: null,
                action: { type: "transform", ops: [] },
              })
            }
          >
            New rule
          </button>
        </div>
      </div>
      {failure && (
        <div
          role="alert"
          className="flex items-start justify-between gap-3 rounded-md bg-red-50 px-3 py-2 text-sm text-red-800 ring-1 ring-red-200"
        >
          <span>That change didn&apos;t save: {failure}</span>
          <button className="underline" onClick={() => setFailure(null)}>
            Dismiss
          </button>
        </div>
      )}

      <Card
        title="Hooks"
        subtitle="Every policy is a hook. Rules below run inside the built-in Rules hook; custom hooks are TypeScript in the repo."
      >
        <table className="w-full text-sm">
          <tbody>
            {(p?.hooks ?? []).map((h) => (
              <tr
                key={h.id}
                className="border-t border-stone-100 first:border-0"
              >
                <td className="w-10 py-2">
                  <Switch
                    on={h.enabled}
                    onChange={(on) =>
                      saveHook.mutate({
                        id: h.id,
                        enabled: on,
                        priority: h.priority,
                        config: h.config,
                      })
                    }
                  />
                </td>
                <td className="py-2">
                  <div className="font-medium">
                    {h.name}{" "}
                    <span className="font-mono text-xs font-normal text-stone-400">
                      {h.id}
                    </span>
                  </div>
                  <div className="text-xs text-stone-500">{h.description}</div>
                </td>
                <td className="text-xs text-stone-500">
                  {h.phases.join(" · ")}
                </td>
                <td className="text-xs text-stone-500">
                  priority {h.priority}
                </td>
                <td className="font-mono text-xs text-stone-500">
                  {Object.keys(h.config).length ? JSON.stringify(h.config) : ""}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>

      {(["token", "request", "event"] as const).map((phase) => (
        <Card
          key={phase}
          title={`${phase[0]!.toUpperCase()}${phase.slice(1)} rules`}
          subtitle={PHASE_HELP[phase]}
        >
          {byPhase[phase].length === 0 ? (
            <p className="text-sm text-stone-400">None.</p>
          ) : (
            <table className="w-full text-sm">
              <tbody>
                {byPhase[phase].map((r) => (
                  <tr
                    key={r.id}
                    className="border-t border-stone-100 align-top first:border-0"
                  >
                    <td className="w-10 py-2">
                      <Switch
                        on={r.enabled}
                        onChange={(on) =>
                          toggle.mutate({ id: r.id, enabled: on })
                        }
                      />
                    </td>
                    <td className="py-2">
                      <div className="flex items-center gap-2">
                        <span
                          className={`font-medium ${r.active ? "" : "text-stone-400"}`}
                        >
                          {r.name}
                        </span>
                        <ActionBadge action={r.action} />
                        {r.overrideState &&
                          r.overrideUntil &&
                          r.overrideUntil > new Date() && (
                            <span className="rounded bg-amber-100 px-1.5 text-xs text-amber-900">
                              {r.overrideState === "paused"
                                ? "paused"
                                : "running"}{" "}
                              · {until(r.overrideUntil)}
                            </span>
                          )}
                      </div>
                      <code className="mt-0.5 block text-xs text-stone-500">
                        {describeCondition(r.condition)}
                      </code>
                    </td>
                    <td className="w-72 space-x-3 py-2 text-right text-xs whitespace-nowrap">
                      {r.overrideState &&
                      r.overrideUntil &&
                      r.overrideUntil > new Date() ? (
                        <button
                          className="text-teal-700"
                          onClick={() =>
                            override.mutate({ id: r.id, state: null })
                          }
                        >
                          End override
                        </button>
                      ) : r.enabled ? (
                        <button
                          className="text-teal-700"
                          onClick={() =>
                            override.mutate({
                              id: r.id,
                              state: "paused",
                              minutes: 15,
                            })
                          }
                        >
                          Pause 15 min
                        </button>
                      ) : (
                        <button
                          className="text-teal-700"
                          onClick={() =>
                            override.mutate({
                              id: r.id,
                              state: "active",
                              minutes: 15,
                            })
                          }
                        >
                          Run for 15 min
                        </button>
                      )}
                      <button
                        className="text-teal-700"
                        onClick={() => setEditing(r)}
                      >
                        Edit
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </Card>
      ))}

      <Preview />

      {editing && (
        <RuleEditor rule={editing} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

function Switch({
  on,
  onChange,
}: {
  on: boolean;
  onChange: (on: boolean) => void;
}) {
  return (
    <button
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={`relative h-5 w-9 rounded-full transition ${on ? "bg-teal-600" : "bg-stone-300"}`}
    >
      <span
        className={`absolute top-0.5 h-4 w-4 rounded-full bg-white transition ${on ? "left-4.5" : "left-0.5"}`}
      />
    </button>
  );
}

function ActionBadge({ action }: { action: Rule["action"] }) {
  const tone: Record<string, string> = {
    deny: "bg-red-50 text-red-800",
    drop: "bg-red-50 text-red-800",
    transform: "bg-amber-50 text-amber-800",
    notify: "bg-sky-50 text-sky-800",
    allow: "bg-green-50 text-green-800",
  };
  const label =
    action.type === "deny"
      ? `deny · ${action.disclosure ?? "explain"}`
      : action.type === "transform"
        ? `transform · ${(action.ops ?? []).length + (action.keep ? 1 : 0)} ops`
        : action.type;
  return (
    <span className={`rounded px-1.5 text-xs ${tone[action.type]}`}>
      {label}
    </span>
  );
}

function describeCondition(c: unknown): string {
  if (!c) return "always";
  const o = c as Record<string, unknown>;
  if (Array.isArray(o.all)) return o.all.map(describeCondition).join(" AND ");
  if (Array.isArray(o.any))
    return `(${o.any.map(describeCondition).join(" OR ")})`;
  if (o.not) return `NOT ${describeCondition(o.not)}`;
  const v = Array.isArray(o.value)
    ? `[${o.value.length} values]`
    : JSON.stringify(o.value ?? "");
  return `${String(o.path)} ${String(o.op)} ${o.op === "exists" ? "" : v}`;
}

function RuleEditor({
  rule,
  onClose,
}: {
  rule: Partial<Rule>;
  onClose: () => void;
}) {
  const utils = api.useUtils();
  const [name, setName] = useState(rule.name ?? "");
  const [phase, setPhase] = useState<Rule["phase"]>(rule.phase ?? "event");
  const [priority, setPriority] = useState(rule.priority ?? 100);
  const [condition, setCondition] = useState(
    JSON.stringify(rule.condition ?? null, null, 2),
  );
  const [action, setAction] = useState(JSON.stringify(rule.action, null, 2));
  const [error, setError] = useState<string | null>(null);
  const save = api.policy.saveRule.useMutation({
    onSuccess: () => {
      void utils.policy.invalidate();
      onClose();
    },
    onError: (e) => setError(e.message),
  });
  const del = api.policy.deleteRule.useMutation({
    onSuccess: () => {
      void utils.policy.invalidate();
      onClose();
    },
    onError: (e) => setError(e.message),
  });

  const submit = () => {
    setError(null);
    if (!name.trim()) return setError("Give the rule a name.");
    let cond: unknown;
    let act: unknown;
    try {
      cond = JSON.parse(condition);
      act = JSON.parse(action);
    } catch {
      return setError("Condition and action must be valid JSON.");
    }
    save.mutate({
      id: rule.id,
      name: name.trim(),
      enabled: rule.enabled ?? true,
      priority,
      phase,
      condition: cond as never,
      action: act as never,
    });
  };

  return (
    <div
      className="fixed inset-0 z-10 flex items-center justify-center bg-black/30 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[90vh] w-full max-w-2xl space-y-3 overflow-auto rounded-xl bg-white p-5 shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="font-semibold">{rule.id ? "Edit rule" : "New rule"}</h2>
        {!rule.id && (
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="text-stone-500">Start from:</span>
            {TEMPLATES.map((t) => (
              <button
                key={t.label}
                className="rounded-full bg-stone-100 px-2 py-0.5 hover:bg-stone-200"
                onClick={() => {
                  setName(t.label);
                  setPhase(t.phase);
                  setCondition(JSON.stringify(t.condition, null, 2));
                  setAction(JSON.stringify(t.action, null, 2));
                }}
              >
                {t.label}
              </button>
            ))}
          </div>
        )}
        <div className="grid grid-cols-3 gap-3 text-sm">
          <label className="col-span-3">
            <span className="text-stone-600">Name</span>
            <input
              className="mt-1 w-full rounded-md border border-stone-300 px-3 py-1.5"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label>
            <span className="text-stone-600">Phase</span>
            <select
              className="mt-1 w-full rounded-md border border-stone-300 px-2 py-1.5"
              value={phase}
              onChange={(e) => setPhase(e.target.value as Rule["phase"])}
            >
              <option value="token">token</option>
              <option value="request">request</option>
              <option value="event">event</option>
            </select>
          </label>
          <label>
            <span className="text-stone-600">Priority</span>
            <input
              type="number"
              className="mt-1 w-full rounded-md border border-stone-300 px-3 py-1.5"
              value={priority}
              onChange={(e) => setPriority(Number(e.target.value))}
            />
          </label>
        </div>
        <p className="text-xs text-stone-500">{PHASE_HELP[phase]}</p>
        <label className="block text-sm">
          <span className="text-stone-600">Condition</span>
          <span className="ml-2 text-xs text-stone-400">
            {"{all|any: [...]}, {not: ...}, {path, op, value}"}. Paths:
            actor.email, client.name, op.name, op.calendarId, op.channel
            (rest|mcp), op.tool, op.name = rules.save | rules.delete |
            hooks.save | policy.read (MCP policy tools), event.organizer.email,
            event.attendees[*].email. <code>null</code> = always.
          </span>
          <textarea
            className="mt-1 h-40 w-full rounded-md border border-stone-300 p-2 font-mono text-xs"
            value={condition}
            onChange={(e) => setCondition(e.target.value)}
          />
        </label>
        <label className="block text-sm">
          <span className="text-stone-600">Action</span>
          <span className="ml-2 text-xs text-stone-400">
            allow · deny (explain|opaque) · notify · drop · transform (keep +
            ops: remove, set, pseudonymize, truncate, filter)
          </span>
          <textarea
            className="mt-1 h-40 w-full rounded-md border border-stone-300 p-2 font-mono text-xs"
            value={action}
            onChange={(e) => setAction(e.target.value)}
          />
        </label>
        {error && <p className="text-sm text-red-600">{error}</p>}
        <div className="flex gap-2">
          <button
            className="rounded-md bg-teal-700 px-4 py-1.5 text-sm text-white disabled:opacity-50"
            disabled={save.isPending}
            onClick={submit}
          >
            Save
          </button>
          <button
            className="rounded-md px-4 py-1.5 text-sm ring-1 ring-stone-300"
            onClick={onClose}
          >
            Cancel
          </button>
          {rule.id && (
            <button
              className="ml-auto text-sm text-red-600"
              onClick={() => del.mutate({ id: rule.id! })}
            >
              Delete
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
