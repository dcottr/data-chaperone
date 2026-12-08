import "server-only";

import { eq, ne } from "drizzle-orm";

import { getDb } from "~/server/db";
import { thirdpartyCalendar, thirdpartyConnection } from "~/server/db/schema";
import {
  CALENDARS,
  seededConnection,
  seededConnectionSettings,
} from "~/server/seed/thirdparty";
import { clearClientCache } from "~/server/thirdparty/google-client";

/**
 * Puts Zynq back to its seeded demo state, for the demo's "reset" button.
 *
 * Keeps the seeded connection's key file: Chaperone may have issued it, and
 * replacing it would break the running demo. Everything else (connections
 * added by hand, edited settings, the rooms and people list, cached tokens)
 * goes back to the seed.
 */
export async function resetThirdparty() {
  const db = getDb();
  const seeded = seededConnectionSettings();
  const reset: string[] = [];

  await db.transaction(async (tx) => {
    const [keep] = await tx
      .select({ id: thirdpartyConnection.id })
      .from(thirdpartyConnection)
      .where(eq(thirdpartyConnection.name, seeded.name))
      .limit(1);

    if (keep) {
      const removed = await tx
        .delete(thirdpartyConnection)
        .where(ne(thirdpartyConnection.id, keep.id))
        .returning({ id: thirdpartyConnection.id });
      reset.push(`${removed.length} added connection(s) removed`);
      await tx
        .update(thirdpartyConnection)
        .set({ apiRoot: seeded.apiRoot, actAs: seeded.actAs })
        .where(eq(thirdpartyConnection.id, keep.id));
      reset.push(`"${seeded.name}" settings restored (key kept)`);
    } else {
      // Never seeded, or deleted by hand: nothing to keep, so seed it afresh.
      const removed = await tx
        .delete(thirdpartyConnection)
        .returning({ id: thirdpartyConnection.id });
      reset.push(`${removed.length} added connection(s) removed`);
      await tx.insert(thirdpartyConnection).values(seededConnection());
      reset.push(`"${seeded.name}" recreated with a placeholder key`);
    }

    await tx.delete(thirdpartyCalendar);
    await tx.insert(thirdpartyCalendar).values(CALENDARS);
    reset.push(`${CALENDARS.length} rooms and people restored`);
  });

  reset.push(`${clearClientCache()} cached client(s) and tokens cleared`);
  return reset;
}
