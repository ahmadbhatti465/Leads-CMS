import { Prisma } from "@prisma/client";

/**
 * On MongoDB, Prisma leaves an optional field out of the document when a create doesn't set it, but
 * its `{ field: null }` filter only matches a stored null. Queries like `deletedAt: null` would then
 * miss every new document. So every create writes null for the optional fields it doesn't set
 * (Json fields excepted: nothing filters on them, and Prisma can't store a plain null there).
 */

type Field = (typeof Prisma.dmmf.datamodel.models)[number]["fields"][number];

const models = new Map(Prisma.dmmf.datamodel.models.map((m) => [m.name, m]));

/** Optional, non-list scalar and enum fields of each model (the ones Prisma would leave unset). */
export const NULLABLE_FIELDS: Record<string, string[]> = Object.fromEntries(
  [...models.values()].map((m) => [
    m.name,
    m.fields.filter((f) => (f.kind === "scalar" || f.kind === "enum") && !f.isRequired && !f.isList && f.type !== "Json").map((f) => f.name),
  ]),
);

const relationFields = new Map(
  [...models.values()].map((m) => [m.name, new Map(m.fields.filter((f) => f.kind === "object").map((f): [string, Field] => [f.name, f]))]),
);

type Data = Record<string, unknown>;
const each = (v: unknown, fn: (d: Data) => void) => (Array.isArray(v) ? v.forEach((d) => fn(d as Data)) : v && fn(v as Data));

/** Fills unset optional fields with null in create data, including nested creates; walks nested updates. */
export function fillNulls(model: string, data: unknown, isCreate: boolean): void {
  if (!data || typeof data !== "object") return;
  if (Array.isArray(data)) return data.forEach((d) => fillNulls(model, d, isCreate));
  const d = data as Data;
  if (isCreate) {
    for (const f of NULLABLE_FIELDS[model] ?? []) {
      // A relation set by connect (e.g. stage: { connect }) fills its foreign key itself.
      if (!(f in d) && !relationSetsKey(model, f, d)) d[f] = null;
    }
  }
  for (const [name, rel] of relationFields.get(model) ?? []) {
    const ops = d[name] as Data | undefined;
    if (!ops || typeof ops !== "object") continue;
    const target = rel.type;
    each(ops.create, (c) => fillNulls(target, c, true));
    each((ops.createMany as Data | undefined)?.data, (c) => fillNulls(target, c, true));
    each(ops.connectOrCreate, (c) => fillNulls(target, c.create, true));
    each(ops.upsert, (u) => {
      fillNulls(target, u.create, true);
      fillNulls(target, u.update, false);
    });
    each(ops.update, (u) => fillNulls(target, "data" in u ? u.data : u, false));
    each(ops.updateMany, (u) => fillNulls(target, u.data, false));
  }
}

function relationSetsKey(model: string, key: string, d: Data) {
  for (const [name, rel] of relationFields.get(model) ?? []) {
    if (rel.relationFromFields?.includes(key) && d[name] !== undefined) return true;
  }
  return false;
}
