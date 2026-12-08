import { randomBytes, scryptSync } from "node:crypto";

import { env } from "~/env";
import { hmac, safeEqual } from "./crypto";

export const SESSION_COOKIE = "chaperone_session";
const SESSION_DAYS = 14;

export function hashPassword(password: string) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt$${salt}$${scryptSync(password, salt, 32).toString("hex")}`;
}

export function checkPassword(password: string, stored: string) {
  const [, salt, hash] = stored.split("$");
  if (!salt || !hash) return false;
  return safeEqual(scryptSync(password, salt, 32).toString("hex"), hash);
}

const secret = () => {
  if (!env.SESSION_SECRET) throw new Error("SESSION_SECRET is not set");
  return env.SESSION_SECRET;
};

/** `userId.expiresAt.signature`, signed with SESSION_SECRET. */
export function sessionCookie(userId: string) {
  const exp = Date.now() + SESSION_DAYS * 86_400_000;
  const value = `${userId}.${exp}.${hmac(secret(), `${userId}.${exp}`)}`;
  const secure = env.NODE_ENV === "production" ? "; Secure" : "";
  return `${SESSION_COOKIE}=${value}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${SESSION_DAYS * 86_400}${secure}`;
}

export const clearedSessionCookie = `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`;

export function readSession(cookieHeader: string | null): string | null {
  const raw = cookieHeader
    ?.split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(`${SESSION_COOKIE}=`))
    ?.slice(SESSION_COOKIE.length + 1);
  if (!raw) return null;
  const [userId, exp, sig] = raw.split(".");
  if (!userId || !exp || !sig) return null;
  if (Number(exp) < Date.now()) return null;
  return safeEqual(sig, hmac(secret(), `${userId}.${exp}`)) ? userId : null;
}
