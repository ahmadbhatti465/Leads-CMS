import { col, stamp, type SettingsDoc } from "@leadflow/db";

const DEFAULTS = { timezone: "Asia/Karachi", defaultCountry: "PK" };

/** Loads a user's settings, creating them with defaults on first access. */
export async function loadSettings(userId: string): Promise<SettingsDoc> {
  const doc = await col
    .settings()
    .findOneAndUpdate({ userId }, { $setOnInsert: { ...stamp(), userId, ...DEFAULTS } }, { upsert: true, returnDocument: "after" });
  // Documents written before a field existed fall back to its default.
  return { ...DEFAULTS, ...doc! };
}
