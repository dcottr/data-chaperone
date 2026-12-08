/**
 * Dotted paths with `[*]` for "every element", shared by rule conditions and
 * field transforms: `organizer.email`, `attendees[*].email`.
 */

type Json = unknown;
type Obj = Record<string, Json>;

const isObj = (v: Json): v is Obj =>
  !!v && typeof v === "object" && !Array.isArray(v);

export function parsePath(path: string): string[] {
  return path
    .replace(/\[\*\]/g, ".*")
    .split(".")
    .filter(Boolean);
}

/** Every value the path reaches (several when it crosses `[*]`). */
export function readAll(root: Json, path: string): Json[] {
  let current: Json[] = [root];
  for (const seg of parsePath(path)) {
    const next: Json[] = [];
    for (const v of current) {
      if (seg === "*") {
        if (Array.isArray(v)) next.push(...(v as Json[]));
      } else if (isObj(v) && seg in v) {
        next.push(v[seg]);
      }
    }
    current = next;
  }
  return current;
}

/**
 * Calls `fn(parent, key)` for every place the path points at, so callers can
 * set or delete. Missing intermediate objects are not created.
 */
export function forEachSlot(
  root: Json,
  path: string,
  fn: (parent: Obj, key: string) => void,
) {
  const segs = parsePath(path);
  const walk = (v: Json, i: number) => {
    const seg = segs[i]!;
    const last = i === segs.length - 1;
    if (seg === "*") {
      if (!Array.isArray(v)) return;
      for (const el of v as Json[]) if (!last) walk(el, i + 1);
      return;
    }
    if (!isObj(v)) return;
    if (last) {
      if (seg in v) fn(v, seg);
    } else if (seg in v) {
      walk(v[seg], i + 1);
    }
  };
  if (segs.length) walk(root, 0);
}

/** Copy of `root` with only the listed paths kept. */
export function project(root: Obj, keep: string[]): Obj {
  const out: Obj = {};
  const copyPath = (src: Json, dst: Obj, segs: string[]) => {
    const [seg, ...rest] = segs;
    if (!seg || !isObj(src) || !(seg in src)) return;
    const value = src[seg];
    if (rest.length === 0) {
      dst[seg] = structuredClone(value);
      return;
    }
    if (rest[0] === "*") {
      if (!Array.isArray(value)) return;
      const arr = (dst[seg] as Obj[] | undefined) ?? value.map(() => ({}));
      dst[seg] = arr;
      (value as Json[]).forEach((el, idx) => {
        if (rest.length === 1) arr[idx] = structuredClone(el) as Obj;
        else copyPath(el, arr[idx]!, rest.slice(1));
      });
      return;
    }
    const child = isObj(dst[seg]) ? (dst[seg]) : {};
    dst[seg] = child;
    copyPath(value, child, rest);
  };
  for (const path of keep) copyPath(root, out, parsePath(path));
  return out;
}
