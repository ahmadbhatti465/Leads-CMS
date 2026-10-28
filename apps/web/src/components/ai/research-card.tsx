"use client";

import { RefreshCw, Search } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { useAgentTask } from "@/hooks/use-agent-task";
import { AiBadge, ProgressLog } from "./ai-ui";

export type Research = {
  summary: string;
  services: string[];
  audience: string;
  location: string;
  brand_tone: string;
  personalization_hooks: string[];
};

export function ResearchCard({
  leadId,
  hasWebsite,
  research,
  researchedAt,
}: {
  leadId: string;
  hasWebsite: boolean;
  research: Research | null;
  researchedAt: string | null;
}) {
  const task = useAgentTask("research");

  async function run(force: boolean) {
    const done = await task.run({ leadId, force });
    if (done?.cached) toast.info("Using research from the last 30 days (no AI used). Click refresh to redo it.");
    else if (done) toast.success("Research saved");
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>About the business</CardTitle>
        {researchedAt && <CardDescription>Researched {researchedAt}</CardDescription>}
        <CardAction>
          {hasWebsite && (
            <Button size="sm" variant="outline" disabled={task.running} onClick={() => run(!!research)}>
              {research ? <RefreshCw /> : <Search />} {research ? "Refresh" : "Research website"} <AiBadge />
            </Button>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-3">
        <ProgressLog {...task} />
        {research ? (
          <>
            <p className="text-sm">{research.summary}</p>
            {research.services.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {research.services.map((s) => (
                  <span key={s} className="rounded-full bg-muted px-2 py-0.5 text-xs">
                    {s}
                  </span>
                ))}
              </div>
            )}
            <dl className="grid gap-1 text-sm sm:grid-cols-2">
              {research.audience && (
                <div>
                  <dt className="text-xs text-muted-foreground">Audience</dt>
                  <dd>{research.audience}</dd>
                </div>
              )}
              {research.brand_tone && (
                <div>
                  <dt className="text-xs text-muted-foreground">Brand tone</dt>
                  <dd>{research.brand_tone}</dd>
                </div>
              )}
            </dl>
            {research.personalization_hooks.length > 0 && (
              <div>
                <p className="text-xs text-muted-foreground">Details worth mentioning</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-5 text-sm">
                  {research.personalization_hooks.map((h) => (
                    <li key={h}>{h}</li>
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          !task.running && (
            <p className="text-sm text-muted-foreground">
              {hasWebsite
                ? "Let AI read their website and summarize what they do — used to personalize scripts."
                : "Add a website to this lead to research it."}
            </p>
          )
        )}
      </CardContent>
    </Card>
  );
}
