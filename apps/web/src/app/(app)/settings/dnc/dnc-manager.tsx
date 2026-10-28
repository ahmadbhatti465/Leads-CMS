"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { Loader2, Plus, Trash2 } from "lucide-react";
import { FormField } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { toastResult } from "@/lib/toast-result";
import { addDoNotContact, removeDoNotContact } from "./actions";

type Entry = { id: string; kind: "EMAIL" | "DOMAIN" | "PHONE"; value: string; reason: string | null; added: string };

export function DncManager({ entries, matchedLeads }: { entries: Entry[]; matchedLeads: { id: string; name: string }[] }) {
  const [values, setValues] = useState("");
  const [reason, setReason] = useState("");
  const [filter, setFilter] = useState("");
  const [pending, startTransition] = useTransition();
  const shown = filter ? entries.filter((e) => e.value.includes(filter.toLowerCase())) : entries;

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Do-not-contact list</CardTitle>
          <CardDescription>
            LeadFlow warns you before you log a message to anyone here and won&apos;t add them to sequences. People who reply
            “unsubscribe” are added automatically.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <FormField id="dnc-values" label="Add emails, domains or phone numbers" hint="One per line or comma-separated. A domain blocks every email at that company.">
            <Textarea id="dnc-values" rows={3} value={values} onChange={(e) => setValues(e.target.value)} placeholder={"owner@business.example\ncompetitor.example\n+92 300 1234567"} />
          </FormField>
          <div className="flex flex-wrap items-end gap-2">
            <FormField id="dnc-reason" label="Reason (optional)" className="min-w-56 flex-1">
              <Input id="dnc-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Asked not to be contacted" />
            </FormField>
            <Button
              disabled={pending || !values.trim()}
              onClick={() =>
                startTransition(async () => {
                  if (toastResult(await addDoNotContact({ values, reason }))) {
                    setValues("");
                    setReason("");
                  }
                })
              }
            >
              {pending ? <Loader2 className="animate-spin" /> : <Plus />} Add
            </Button>
          </div>
        </CardContent>
      </Card>

      {matchedLeads.length > 0 && (
        <Card className="gap-3 border-warning/50">
          <CardHeader>
            <CardTitle className="text-sm">Leads matching this list ({matchedLeads.length})</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-2">
            {matchedLeads.map((l) => (
              <Link key={l.id} href={`/leads/${l.id}`} className="rounded-full border px-2.5 py-0.5 text-sm hover:bg-accent">
                {l.name}
              </Link>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Entries ({entries.length})</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-3">
          {entries.length > 8 && <Input aria-label="Search entries" placeholder="Search…" value={filter} onChange={(e) => setFilter(e.target.value)} className="max-w-xs" />}
          <ul className="divide-y">
            {shown.map((e) => (
              <li key={e.id} className="flex items-center gap-3 py-2 text-sm">
                <Badge variant="outline" className="w-16 justify-center">
                  {e.kind.toLowerCase()}
                </Badge>
                <span className="min-w-0 flex-1 truncate font-medium">{e.value}</span>
                <span className="hidden truncate text-muted-foreground sm:inline">{e.reason}</span>
                <span className="text-xs text-muted-foreground">{e.added}</span>
                <Button size="icon-sm" variant="ghost" aria-label={`Remove ${e.value}`} disabled={pending} onClick={() => startTransition(async () => void toastResult(await removeDoNotContact(e.id)))}>
                  <Trash2 />
                </Button>
              </li>
            ))}
            {entries.length === 0 && <li className="py-4 text-sm text-muted-foreground">Nobody on the list yet.</li>}
          </ul>
        </CardContent>
      </Card>
    </div>
  );
}
