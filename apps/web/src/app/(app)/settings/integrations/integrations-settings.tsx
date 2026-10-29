"use client";

import { useState, useTransition } from "react";
import { ExternalLink, KeyRound, Loader2, RefreshCw, Send, Trash2, Webhook } from "lucide-react";
import { CopyButton } from "@/components/copy-button";
import { FormField } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/misc";
import { toastResult } from "@/lib/toast-result";
import { createApiToken, revokeApiToken, rotateWebhookSecret, saveWebhook, sendTestWebhook } from "./actions";

function OneTimeSecret({ label, value, onDismiss }: { label: string; value: string; onDismiss: () => void }) {
  return (
    <div className="grid gap-2 rounded-lg border border-warning/50 bg-warning/10 p-3">
      <p className="text-sm font-medium">{label} — copy it now, it won&apos;t be shown again.</p>
      <div className="flex gap-2">
        <code className="min-w-0 flex-1 truncate rounded bg-background px-2 py-1.5 font-mono text-xs">{value}</code>
        <CopyButton text={value} label="Copy" toastLabel="Copied" />
      </div>
      <Button size="sm" variant="ghost" className="justify-self-start" onClick={onDismiss}>
        I&apos;ve saved it
      </Button>
    </div>
  );
}

export function IntegrationsSettings({
  token,
  webhook,
  events,
  apiBase,
  n8nUrl,
}: {
  token: { last4: string; usedAt: string | null } | null;
  webhook: { url: string; events: string[]; hasSecret: boolean };
  events: { key: string; description: string }[];
  apiBase: string;
  n8nUrl: string;
}) {
  const [newToken, setNewToken] = useState<string | null>(null);
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [url, setUrl] = useState(webhook.url);
  const [selected, setSelected] = useState<string[]>(webhook.events.length ? webhook.events : ["lead.created", "reply.classified", "task.due"]);
  const [pending, startTransition] = useTransition();
  const run = (fn: () => Promise<void>) => startTransition(fn);

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Webhook className="size-4" /> Automate with n8n (free, self-hosted)
          </CardTitle>
          <CardDescription>
            n8n runs next to LeadFlow (<code className="font-mono">docker compose up -d n8n</code>). Ready-made workflows are in{" "}
            <code className="font-mono">integrations/n8n/</code> — see <code className="font-mono">integrations/n8n/README.md</code>.
          </CardDescription>
          <CardAction>
            <Button size="sm" variant="outline" asChild>
              <a href={n8nUrl} target="_blank" rel="noreferrer">
                Open n8n <ExternalLink />
              </a>
            </Button>
          </CardAction>
        </CardHeader>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <KeyRound className="size-4" /> API token
          </CardTitle>
          <CardDescription>
            Lets n8n add leads, log replies and meetings, and start audits. Send it as <code className="font-mono">Authorization: Bearer lf_…</code>.
          </CardDescription>
          <CardAction>{token ? <Badge variant="success">Active · …{token.last4}</Badge> : <Badge variant="secondary">Not created</Badge>}</CardAction>
        </CardHeader>
        <CardContent className="grid gap-3">
          {newToken && <OneTimeSecret label="Your new API token" value={newToken} onDismiss={() => setNewToken(null)} />}
          {token && <p className="text-xs text-muted-foreground">Last used: {token.usedAt ?? "never"}</p>}
          <div className="grid gap-1 text-sm">
            <p className="text-xs font-medium text-muted-foreground">API base URL</p>
            <div className="flex gap-2">
              <code className="min-w-0 flex-1 truncate rounded bg-muted px-2 py-1.5 font-mono text-xs">{apiBase}</code>
              <CopyButton text={apiBase} size="icon-sm" variant="ghost" label="Copy URL" />
            </div>
            <p className="text-xs text-muted-foreground">
              From n8n in Docker use <code className="font-mono">http://host.docker.internal:3000/api/integrations</code> (LeadFlow running with npm run dev) or{" "}
              <code className="font-mono">http://web:3000/api/integrations</code> (LeadFlow in Docker).
            </p>
          </div>
        </CardContent>
        <CardFooter className="gap-2">
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => {
                const res = await createApiToken();
                if (toastResult(res)) setNewToken(res.data.token);
              })
            }
          >
            {pending ? <Loader2 className="animate-spin" /> : <RefreshCw />} {token ? "Replace token" : "Create token"}
          </Button>
          {token && (
            <Button variant="ghost" disabled={pending} onClick={() => run(async () => void toastResult(await revokeApiToken()))}>
              <Trash2 /> Revoke
            </Button>
          )}
        </CardFooter>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Send className="size-4" /> Webhook (LeadFlow → n8n)
          </CardTitle>
          <CardDescription>
            LeadFlow POSTs a JSON event to this URL. Each request is signed: header <code className="font-mono">X-LeadFlow-Signature</code> ={" "}
            <code className="font-mono">sha256=HMAC(secret, body)</code>.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          {newSecret && <OneTimeSecret label="Webhook signing secret" value={newSecret} onDismiss={() => setNewSecret(null)} />}
          <FormField id="wh-url" label="n8n webhook URL" hint="e.g. http://localhost:5678/webhook/leadflow (production URL of an active workflow)">
            <Input id="wh-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://localhost:5678/webhook/leadflow" />
          </FormField>
          <div className="grid gap-2">
            <p className="text-sm font-medium">Send these events</p>
            {events.map((e) => (
              <label key={e.key} className="flex items-start gap-2 text-sm">
                <Checkbox
                  className="mt-0.5"
                  checked={selected.includes(e.key)}
                  onCheckedChange={(v) => setSelected((s) => (v ? [...s, e.key] : s.filter((x) => x !== e.key)))}
                />
                <span>
                  <code className="font-mono text-xs">{e.key}</code> <span className="text-muted-foreground">— {e.description}</span>
                </span>
              </label>
            ))}
          </div>
        </CardContent>
        <CardFooter className="flex-wrap gap-2">
          <Button
            disabled={pending}
            onClick={() =>
              run(async () => {
                const res = await saveWebhook({ url, events: selected });
                if (toastResult(res) && res.data.secret) setNewSecret(res.data.secret);
              })
            }
          >
            Save webhook
          </Button>
          <Button variant="outline" disabled={pending || !webhook.url} onClick={() => run(async () => void toastResult(await sendTestWebhook()))}>
            Send test event
          </Button>
          {webhook.hasSecret && (
            <Button
              variant="ghost"
              disabled={pending}
              onClick={() =>
                run(async () => {
                  const res = await rotateWebhookSecret();
                  if (toastResult(res)) setNewSecret(res.data.secret);
                })
              }
            >
              New signing secret
            </Button>
          )}
        </CardFooter>
      </Card>
    </div>
  );
}
