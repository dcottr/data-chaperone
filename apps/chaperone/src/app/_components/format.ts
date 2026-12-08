export const DECISION_COLORS = {
  allowed: "#16a34a",
  modified: "#d97706",
  denied: "#dc2626",
  error: "#7c3aed",
} as const;

export type DecisionKey = keyof typeof DECISION_COLORS;

export const DECISION_BADGE: Record<DecisionKey, string> = {
  allowed: "bg-green-50 text-green-800 ring-green-200",
  modified: "bg-amber-50 text-amber-800 ring-amber-200",
  denied: "bg-red-50 text-red-800 ring-red-200",
  error: "bg-violet-50 text-violet-800 ring-violet-200",
};

export const ms = (n: number) =>
  n >= 1000 ? `${(n / 1000).toFixed(1)}s` : `${Math.round(n)}ms`;

export const pct = (n: number | null) =>
  n === null ? "—" : `${Math.round(n * 100)}%`;

export function timeOfDay(iso: string | number) {
  return new Date(iso).toLocaleTimeString([], {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

/** Room calendar ids are long; show something a human recognizes. */
export function shortCalendar(id: string) {
  if (id.endsWith("@resource.calendar.google.com"))
    return `room ${id.slice(4, 12)}…`;
  return id;
}
