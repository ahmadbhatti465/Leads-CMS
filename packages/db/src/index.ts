import { Prisma, PrismaClient } from "@prisma/client";
import { fillNulls } from "./nulls";

// Named value exports: `export *` of the CommonJS client loses them under Next.js's bundler.
export { Prisma, PrismaClient };
export type * from "@prisma/client";

function createClient() {
  if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
  // See nulls.ts: creates store null for unset optional fields so `{ field: null }` filters match.
  return new PrismaClient().$extends({
    query: {
      $allModels: {
        create({ model, args, query }) {
          fillNulls(model, args.data, true);
          return query(args);
        },
        createMany({ model, args, query }) {
          fillNulls(model, args.data, true);
          return query(args);
        },
        upsert({ model, args, query }) {
          fillNulls(model, args.create, true);
          fillNulls(model, args.update, false);
          return query(args);
        },
        update({ model, args, query }) {
          fillNulls(model, args.data, false);
          return query(args);
        },
      },
    },
  }) as unknown as PrismaClient;
}

const globalForPrisma = globalThis as unknown as { prisma?: PrismaClient };

function client(): PrismaClient {
  // Reused across hot reloads in dev (and across imports in production).
  globalForPrisma.prisma ??= createClient();
  return globalForPrisma.prisma;
}

/**
 * Shared Prisma client, created on first use — so importing this module never needs a database
 * (e.g. `next build` collecting page data without DATABASE_URL).
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop) {
    const c = client();
    const value = Reflect.get(c, prop, c);
    return typeof value === "function" ? value.bind(c) : value;
  },
});
export { NULLABLE_FIELDS } from "./nulls";
export * from "./defaults";
