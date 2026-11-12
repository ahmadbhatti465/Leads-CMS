import "server-only";
import { NextResponse } from "next/server";
import type { z } from "zod";
import { publicMessage } from "@/lib/errors";
import { userIdFromToken } from "@/lib/integrations";

type Handler<T> = (ctx: { userId: string; body: T; req: Request }) => Promise<Response>;

const unauthorized = () =>
  NextResponse.json(
    { error: "Missing or invalid API token. Create one in LeadFlow → Settings → Integrations and send it as 'Authorization: Bearer lf_…'." },
    { status: 401 },
  );

/** Wraps an integration route: checks the Bearer token, parses + validates JSON, returns clean errors. */
export function integrationRoute<S extends z.ZodType>(schema: S | null, handler: Handler<z.infer<S>>) {
  return async (req: Request) => {
    const userId = await userIdFromToken(req.headers.get("authorization"));
    if (!userId) return unauthorized();
    let body: unknown = null;
    if (schema) {
      body = req.method === "GET" ? Object.fromEntries(new URL(req.url).searchParams) : await req.json().catch(() => undefined);
      const parsed = schema.safeParse(body);
      if (!parsed.success) {
        return NextResponse.json(
          { error: "Invalid request", issues: parsed.error.issues.map((i) => ({ path: i.path.join("."), message: i.message })) },
          { status: 400 },
        );
      }
      body = parsed.data;
    }
    try {
      return await handler({ userId, body: body as z.infer<S>, req });
    } catch (err) {
      return NextResponse.json({ error: publicMessage(err, "Internal error — see the LeadFlow server log.", "[integrations]") }, { status: 500 });
    }
  };
}

/** Same as integrationRoute, for routes with a dynamic [id] segment. */
export function integrationRouteWithId<S extends z.ZodType>(schema: S | null, handler: (ctx: { userId: string; body: z.infer<S>; id: string; req: Request }) => Promise<Response>) {
  return async (req: Request, ctx: { params: Promise<{ id: string }> }) => {
    const { id } = await ctx.params;
    return integrationRoute(schema, (c) => handler({ ...c, id }))(req);
  };
}
