"use client";

import { useState, useTransition } from "react";
import { SocialIcon } from "@/components/leads/social-icon";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { toastResult } from "@/lib/toast-result";
import { removeYoutubeKey, saveYoutubeKey } from "./actions";

export function YoutubeKeyCard({ last4 }: { last4: string | null }) {
  const [key, setKey] = useState("");
  const [pending, startTransition] = useTransition();

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <SocialIcon platform="YOUTUBE" className="size-5 text-[8px]" /> YouTube Data API (optional, free)
        </CardTitle>
        <CardDescription>
          Lets the social audit read a lead&apos;s YouTube channel (subscribers, upload frequency, views) from any channel link. Create a key at
          console.cloud.google.com → enable &quot;YouTube Data API v3&quot; → Credentials. The free quota (10,000 units/day) covers ~3,000 audits.
          Without a key, only youtube.com/channel/UC… links can be read.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-2">
        {last4 ? (
          <>
            <span className="font-mono text-sm">AIza…{last4}</span>
            <Button size="sm" variant="outline" disabled={pending} onClick={() => startTransition(async () => void toastResult(await removeYoutubeKey()))}>
              Remove
            </Button>
          </>
        ) : (
          <form
            className="flex w-full max-w-lg gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              startTransition(async () => {
                if (toastResult(await saveYoutubeKey({ key }))) setKey("");
              });
            }}
          >
            <Input type="password" autoComplete="off" placeholder="AIza…" value={key} onChange={(e) => setKey(e.target.value)} aria-label="YouTube API key" />
            <Button type="submit" size="sm" disabled={pending || !key}>
              {pending ? "Testing…" : "Save"}
            </Button>
          </form>
        )}
      </CardContent>
    </Card>
  );
}
