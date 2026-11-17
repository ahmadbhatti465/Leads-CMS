import { prisma } from "@leadflow/db";

/**
 * Loads a user's settings row, creating it with defaults on first access.
 */
export function loadSettings(userId: string) {
  return prisma.settings.upsert({
    where: { userId },
    update: {},
    create: { userId },
  });
}
