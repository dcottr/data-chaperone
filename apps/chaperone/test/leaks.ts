/**
 * Finds `pattern` anywhere in a JSON value: in plain strings, and in any
 * base64 or base64url run inside a string once decoded (htmlLink's `eid`,
 * opaque ids, page tokens). Returns where each hit was found.
 */
export function findLeaks(value: unknown, pattern: RegExp): string[] {
  const hits: string[] = [];
  const check = (s: string, where: string) => {
    if (pattern.test(s)) hits.push(`${where}: ${s.slice(0, 120)}`);
    for (const run of s.match(/[A-Za-z0-9+/_-]{12,}={0,2}/g) ?? []) {
      for (const decoded of decodings(run)) {
        if (pattern.test(decoded))
          hits.push(
            `${where} (decoded ${run.slice(0, 24)}…): ${decoded.slice(0, 120)}`,
          );
      }
    }
  };
  const walk = (v: unknown, where: string) => {
    if (typeof v === "string") check(v, where);
    else if (Array.isArray(v)) v.forEach((el, i) => walk(el, `${where}[${i}]`));
    else if (v && typeof v === "object")
      for (const [k, el] of Object.entries(v)) {
        check(k, `${where}.<key>`);
        walk(el, `${where}.${k}`);
      }
  };
  walk(value, "$");
  return hits;
}

function decodings(run: string): string[] {
  const out: string[] = [];
  const bare = run.replace(/=+$/, "");
  // Every 4-char alignment, so a run that starts mid-token still decodes.
  for (let skip = 0; skip < 4; skip++) {
    const part = bare.slice(skip);
    for (const enc of ["base64", "base64url"] as const) {
      const text = Buffer.from(part, enc).toString("latin1");
      if (/[\x20-\x7e]{6,}/.test(text)) out.push(text);
    }
  }
  return out;
}

/** Any Hooli person's address; rooms live under resource.calendar.google.com. */
export const HOOLI_EMAIL = /[a-z0-9._%+-]+@hooli\.com/i;
