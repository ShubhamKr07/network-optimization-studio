import { inArray } from "drizzle-orm";
import { db, appSettingsTable } from "@workspace/db";
import { invalidateSettingsCache } from "../../services/settings.js";

/** app_settings is global on the shared nos_dev: snapshot these keys' rows before a suite writes them, and put them back after. */
export async function snapshotSettings(keys: string[]): Promise<() => Promise<void>> {
  const before = await db.select().from(appSettingsTable).where(inArray(appSettingsTable.key, keys));
  return async () => {
    await db.delete(appSettingsTable).where(inArray(appSettingsTable.key, keys));
    if (before.length) await db.insert(appSettingsTable).values(before);
    invalidateSettingsCache();
  };
}
