import { prisma, DEFAULT_MODELS } from "@leadflow/db";

/**
 * Loads a user's settings row, creating it with defaults on first access.
 * Plain function (no Next.js/React APIs) so the background worker can use it too.
 */
export function loadSettings(userId: string) {
  return prisma.settings.upsert({
    where: { userId },
    update: {},
    create: { userId, defaultModels: DEFAULT_MODELS },
  });
}
