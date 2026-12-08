import { rateLimitHook } from "./rate-limit";
import { rulesHook } from "./rules-hook";
import type { Hook } from "./types";

/**
 * Every policy hook Chaperone knows about. To add one, write it in this
 * folder and list it here; it starts disabled until an admin turns it on.
 */
export const HOOKS: Hook[] = [rulesHook, rateLimitHook];

export const hookById = new Map(HOOKS.map((h) => [h.id, h]));
