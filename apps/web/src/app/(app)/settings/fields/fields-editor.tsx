"use client";

import { useState, useTransition } from "react";
import { Loader2, Plus, Save, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { toastResult } from "@/lib/toast-result";
import { deleteCustomField, saveCustomField } from "../actions";

type FieldType = "TEXT" | "NUMBER" | "DATE" | "URL" | "SELECT";
type Field = { id: string; key: string; label: string; type: FieldType; options: string[] };

const TYPES: { value: FieldType; label: string }[] = [
  { value: "TEXT", label: "Text" },
  { value: "NUMBER", label: "Number" },
  { value: "DATE", label: "Date" },
  { value: "URL", label: "Link" },
  { value: "SELECT", label: "Dropdown" },
];

function FieldRow({ field }: { field: Field | null }) {
  const [label, setLabel] = useState(field?.label ?? "");
  const [type, setType] = useState<FieldType>(field?.type ?? "TEXT");
  const [options, setOptions] = useState(field?.options.join(", ") ?? "");
  const [pending, startTransition] = useTransition();
  const dirty = !field || label !== field.label || type !== field.type || options !== field.options.join(", ");

  return (
    <form
      className="grid gap-2 py-3 sm:grid-cols-[1fr_9rem_1fr_auto] sm:items-start"
      onSubmit={(e) => {
        e.preventDefault();
        startTransition(async () => {
          const ok = toastResult(await saveCustomField(field?.id ?? null, { label, type, options }));
          if (ok && !field) {
            setLabel("");
            setOptions("");
            setType("TEXT");
          }
        });
      }}
    >
      <div>
        <Input aria-label="Field label" placeholder={field ? "" : "New field, e.g. Monthly budget"} value={label} onChange={(e) => setLabel(e.target.value)} />
        {field && <p className="mt-1 font-mono text-[11px] text-muted-foreground">key: {field.key}</p>}
      </div>
      <NativeSelect aria-label="Field type" value={type} onChange={(e) => setType(e.target.value as FieldType)}>
        {TYPES.map((t) => (
          <option key={t.value} value={t.value}>
            {t.label}
          </option>
        ))}
      </NativeSelect>
      {type === "SELECT" ? (
        <Input aria-label="Options" placeholder="Options, comma-separated" value={options} onChange={(e) => setOptions(e.target.value)} />
      ) : (
        <div className="hidden sm:block" />
      )}
      <div className="flex gap-1">
        <Button type="submit" size="sm" variant={field ? "outline" : "default"} disabled={!dirty || !label.trim() || pending}>
          {pending ? <Loader2 className="animate-spin" /> : field ? <Save /> : <Plus />}
          {field ? "Save" : "Add"}
        </Button>
        {field && (
          <Button
            type="button"
            size="icon-sm"
            variant="ghost"
            aria-label={`Delete ${field.label}`}
            disabled={pending}
            onClick={() => startTransition(async () => void toastResult(await deleteCustomField(field.id)))}
          >
            <Trash2 />
          </Button>
        )}
      </div>
    </form>
  );
}

export function FieldsEditor({ fields }: { fields: Field[] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Custom fields</CardTitle>
        <CardDescription>
          Extra lead properties you can map during import, edit on each lead, and export. Deleting a field hides it but keeps
          the stored values.
        </CardDescription>
      </CardHeader>
      <CardContent className="divide-y">
        {fields.map((f) => (
          <FieldRow key={`${f.id}-${f.label}-${f.type}-${f.options.join()}`} field={f} />
        ))}
        <FieldRow field={null} />
      </CardContent>
    </Card>
  );
}
