"use client";

import { useEffect, useState, useTransition } from "react";
import { AlertTriangle, Check, ExternalLink, Loader2, Mail, Send } from "lucide-react";
import { toast } from "sonner";
import { composerInfo } from "@/app/(app)/tasks/composer-actions";
import { markSent } from "@/app/(app)/tasks/actions";
import { copyText } from "@/components/copy-button";
import { FormField } from "@/components/form-field";
import { SocialIcon } from "@/components/leads/social-icon";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/misc";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { CALL_OUTCOMES } from "@/lib/leads/schemas";
import { composeEmailBody, gmailComposeUrl, MAX_COMPOSE_URL, mailtoUrl } from "@/lib/email-compose";
import { cn } from "@/lib/utils";
import { safeHref } from "@/lib/safe-href";

type Info = NonNullable<Awaited<ReturnType<typeof composerInfo>>>;
export type ComposerChannel = "email" | "dm" | "call" | "loom";

export type ComposerProps = {
  leadId: string;
  channel: ComposerChannel;
  subjects?: string[];
  body?: string | null;
  taskId?: string;
  scriptId?: string;
  dmPlatform?: string;
  onDone?: () => void;
};

/**
 * The manual outreach workflow. LeadFlow never sends anything: you copy or open the draft in your
 * own Gmail / mail app / social app, send it yourself, then click "Mark as sent".
 */
export function Composer({ leadId, channel, subjects = [], body: initialBody, taskId, scriptId, dmPlatform, onDone }: ComposerProps) {
  const [info, setInfo] = useState<Info | null>(null);
  const [subject, setSubject] = useState(subjects[0] ?? "");
  const [body, setBody] = useState(initialBody ?? "");
  const [addSignature, setAddSignature] = useState(true);
  const [addOptOut, setAddOptOut] = useState(false);
  const [confirmDnc, setConfirmDnc] = useState(false);
  const [platform, setPlatform] = useState(dmPlatform ?? "instagram");
  const [outcome, setOutcome] = useState<string>(CALL_OUTCOMES[0]);
  const [url, setUrl] = useState("");
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let alive = true;
    composerInfo(leadId).then((i) => {
      if (!alive || !i) return;
      setInfo(i);
      setAddOptOut(i.optOutEnabled);
      setAddSignature(!!i.signature);
    });
    return () => {
      alive = false;
    };
  }, [leadId]);

  const finalBody =
    channel === "email" ? composeEmailBody(body, { signature: info?.signature, optOut: info?.optOutText, addSignature, addOptOut }) : body;
  const to = info?.email ?? "";
  const gmail = to ? gmailComposeUrl(to, subject, finalBody) : "";
  const tooLong = gmail.length > MAX_COMPOSE_URL;
  const overLimit = info ? info.sentToday >= info.limit : false;
  const profile = info?.socials.find((s) => s.platform.toLowerCase() === platform);

  function done() {
    startTransition(async () => {
      const res = await markSent({
        leadId,
        taskId,
        scriptId,
        channel,
        subject: channel === "email" ? subject : undefined,
        body: channel === "loom" || channel === "call" ? body || undefined : finalBody,
        platform: channel === "dm" ? platform : undefined,
        outcome: channel === "call" ? outcome : undefined,
        url: channel === "loom" ? url : undefined,
        confirmDnc,
      });
      if (!res.ok) {
        if (res.fieldErrors?.dnc) setInfo((i) => (i ? { ...i, dnc: true } : i));
        toast.error(res.error);
        return;
      }
      toast.success(res.message);
      if (res.data.warning) toast.warning(res.data.warning, { duration: 8000 });
      onDone?.();
    });
  }

  return (
    <div className="grid gap-4">
      {info?.dnc && (
        <div className="grid gap-2 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm">
          <p className="flex items-center gap-2 font-medium text-destructive">
            <AlertTriangle className="size-4" /> {info.name} is on your do-not-contact list.
          </p>
          <label className="flex items-center gap-2">
            <Checkbox checked={confirmDnc} onCheckedChange={(v) => setConfirmDnc(!!v)} /> I understand — log it anyway
          </label>
        </div>
      )}

      {channel === "email" && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
            <span className="text-muted-foreground">
              To: <span className="font-medium text-foreground">{to || "no email on file"}</span>
            </span>
            {info && (
              <span className={cn("rounded-full px-2 py-0.5 text-xs", overLimit ? "bg-destructive/10 text-destructive" : "bg-muted text-muted-foreground")}>
                Sent today: {info.sentToday}/{info.limit}
              </span>
            )}
          </div>
          <FormField id="c-subject" label="Subject">
            {subjects.length > 1 ? (
              <div className="grid gap-1.5">
                <NativeSelect aria-label="Subject options" value={subjects.includes(subject) ? subject : ""} onChange={(e) => e.target.value && setSubject(e.target.value)}>
                  <option value="">Custom…</option>
                  {subjects.map((s) => (
                    <option key={s} value={s}>
                      {s}
                    </option>
                  ))}
                </NativeSelect>
                <Input id="c-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
              </div>
            ) : (
              <Input id="c-subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
            )}
          </FormField>
        </>
      )}

      {channel === "dm" && (
        <div className="flex flex-wrap items-end gap-2">
          <FormField id="c-platform" label="Platform" className="w-40">
            <NativeSelect id="c-platform" value={platform} onChange={(e) => setPlatform(e.target.value)}>
              {["instagram", "linkedin", "facebook", "x", "tiktok", "whatsapp", "other"].map((p) => (
                <option key={p} value={p}>
                  {p.charAt(0).toUpperCase() + p.slice(1)}
                </option>
              ))}
            </NativeSelect>
          </FormField>
          {profile && safeHref(profile.url) && (
            <Button variant="outline" asChild>
              <a href={safeHref(profile.url)!} target="_blank" rel="noreferrer">
                <SocialIcon platform={profile.platform} className="size-5" /> Open profile <ExternalLink />
              </a>
            </Button>
          )}
        </div>
      )}

      {channel === "call" && (
        <FormField id="c-outcome" label="Call outcome">
          <NativeSelect id="c-outcome" value={outcome} onChange={(e) => setOutcome(e.target.value)}>
            {CALL_OUTCOMES.map((o) => (
              <option key={o}>{o}</option>
            ))}
          </NativeSelect>
        </FormField>
      )}

      {channel === "loom" && (
        <FormField id="c-url" label="Loom link (after you record it)">
          <Input id="c-url" type="url" placeholder="https://www.loom.com/share/…" value={url} onChange={(e) => setUrl(e.target.value)} />
        </FormField>
      )}

      <FormField
        id="c-body"
        label={{ email: "Email", dm: "Message", call: "Talking points / notes", loom: "Script / notes" }[channel]}
      >
        <Textarea id="c-body" rows={channel === "email" ? 10 : 7} value={body} onChange={(e) => setBody(e.target.value)} />
      </FormField>

      {channel === "email" && info && (
        <div className="flex flex-wrap gap-4 text-sm">
          {info.signature && (
            <label className="flex items-center gap-2">
              <Checkbox checked={addSignature} onCheckedChange={(v) => setAddSignature(!!v)} /> Add signature
            </label>
          )}
          {info.optOutText && (
            <label className="flex items-center gap-2">
              <Checkbox checked={addOptOut} onCheckedChange={(v) => setAddOptOut(!!v)} /> Add opt-out line
            </label>
          )}
        </div>
      )}

      <div className="flex flex-wrap gap-2 border-t pt-4">
        {channel === "email" && (
          <>
            <Button variant="outline" size="sm" disabled={!subject} onClick={() => copyText(subject, "Subject copied")}>
              Copy subject
            </Button>
            <Button variant="outline" size="sm" disabled={!finalBody} onClick={() => copyText(finalBody, "Email copied")}>
              Copy body
            </Button>
            <Button variant="outline" size="sm" asChild disabled={!to}>
              <a
                href={to ? gmail : undefined}
                target="_blank"
                rel="noreferrer"
                onClick={(e) => {
                  if (!to) e.preventDefault();
                  if (tooLong) toast.info("Long email — if Gmail cuts it off, use Copy body instead.");
                }}
              >
                <Mail /> Open in Gmail
              </a>
            </Button>
            <Button variant="outline" size="sm" asChild disabled={!to}>
              <a href={to ? mailtoUrl(to, subject, finalBody) : undefined}>
                <Send /> Open in mail app
              </a>
            </Button>
          </>
        )}
        {channel !== "email" && body && (
          <Button variant="outline" size="sm" onClick={() => copyText(body, "Copied")}>
            Copy
          </Button>
        )}
        <Button size="sm" className="ml-auto" onClick={done} disabled={pending || (info?.dnc && !confirmDnc)}>
          {pending ? <Loader2 className="animate-spin" /> : <Check />}
          {channel === "email" || channel === "dm" ? "Mark as sent" : channel === "call" ? "Log call" : "Mark as sent"}
        </Button>
      </div>
      {channel === "email" && (
        <p className="text-xs text-muted-foreground">
          LeadFlow never sends email. Send it from your own inbox, then click “Mark as sent” to log it and schedule the next step.
        </p>
      )}
    </div>
  );
}
