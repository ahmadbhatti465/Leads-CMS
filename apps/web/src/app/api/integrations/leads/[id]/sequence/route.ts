import { NextResponse } from "next/server";
import { z } from "zod";
import { publicMessage } from "@/lib/errors";
import { integrationRouteWithId } from "@/lib/integration-api";
import { enrollLeads } from "@/lib/sequences/engine";

export const dynamic = "force-dynamic";

/** POST /api/integrations/leads/{id}/sequence { sequenceId } — add the lead to a sequence. */
export const POST = integrationRouteWithId(z.object({ sequenceId: z.string().min(1) }), async ({ userId, id, body }) => {
  try {
    return NextResponse.json(await enrollLeads(userId, body.sequenceId, [id]));
  } catch (err) {
    return NextResponse.json({ error: publicMessage(err, "Couldn't enroll", "[integrations]") }, { status: 400 });
  }
});
