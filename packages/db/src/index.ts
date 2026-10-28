import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "./generated/prisma/client";

export * from "./generated/prisma/client";

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function createClient() {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) throw new Error("DATABASE_URL is not set");
  return new PrismaClient({ adapter: new PrismaPg({ connectionString }) });
}

function client(): PrismaClient {
  // Reused across hot reloads in dev (and across imports in production).
  globalForPrisma.prisma ??= createClient();
  return globalForPrisma.prisma;
}

/**
 * Shared Prisma client, created on first use — so importing this module never needs a database
 * (e.g. `next build` collecting page data inside Docker, where DATABASE_URL isn't set).
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const c = client();
    const value = Reflect.get(c, prop, c);
    return typeof value === "function" ? value.bind(c) : value;
  },
});
export * from "./defaults";
