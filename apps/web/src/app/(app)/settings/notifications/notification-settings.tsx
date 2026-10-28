"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { BellRing, CheckCircle2, Loader2, Send } from "lucide-react";
import { toast } from "sonner";
import { FormField } from "@/components/form-field";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Checkbox } from "@/components/ui/misc";
import { Switch } from "@/components/ui/switch";
import { toastResult } from "@/lib/toast-result";
import { removeTelegram, saveDigest, savePreferences, saveTelegram, sendDigestNow, sendTestPush } from "./actions";

type Pref = { type: string; label: string; inApp: boolean; push: boolean; telegram: boolean };

function urlBase64ToUint8Array(base64: string) {
  const padding = "=".repeat((4 - (base64.length % 4)) % 4);
  const raw = atob((base64 + padding).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
}

function PushCard({ vapidPublicKey, devices }: { vapidPublicKey: string | null; devices: number }) {
  const [busy, setBusy] = useState(false);
  async function enable() {
    if (!vapidPublicKey) return toast.error("VAPID keys aren't configured in .env.");
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) return toast.error("This browser doesn't support push notifications.");
    setBusy(true);
    try {
      const permission = await Notification.requestPermission();
      if (permission !== "granted") throw new Error("Notifications are blocked in this browser's site settings.");
      const reg = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(vapidPublicKey) }));
      const res = await fetch("/api/push", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(sub.toJSON()) });
      if (!res.ok) throw new Error("Couldn't save the subscription.");
      toast.success("Push enabled on this device");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't enable push");
    } finally {
      setBusy(false);
    }
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <BellRing className="size-4" /> Browser push
        </CardTitle>
        <CardDescription>Free, self-hosted Web Push. Works on desktop and Android; on iPhone, add LeadFlow to your home screen first.</CardDescription>
        <CardAction>
          <Badge variant={devices ? "success" : "secondary"}>{devices} device{devices === 1 ? "" : "s"}</Badge>
        </CardAction>
      </CardHeader>
      <CardFooter className="flex-wrap gap-2">
        <Button onClick={enable} disabled={busy}>
          {busy && <Loader2 className="animate-spin" />} Enable on this device
        </Button>
        <Button variant="outline" onClick={async () => toastResult(await sendTestPush())}>
          Send test
        </Button>
      </CardFooter>
    </Card>
  );
}

function TelegramCard({ connected, chatId: initialChat }: { connected: boolean; chatId: string }) {
  const [token, setToken] = useState("");
  const [chatId, setChatId] = useState(initialChat);
  const [pending, startTransition] = useTransition();
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Send className="size-4" /> Telegram (phone alerts)
        </CardTitle>
        <CardDescription>
          Free. Create a bot with{" "}
          <a href="https://t.me/BotFather" target="_blank" rel="noreferrer" className="underline">
            @BotFather
          </a>{" "}
          (send /newbot), open your new bot and press Start, then get your chat ID from{" "}
          <a href="https://t.me/userinfobot" target="_blank" rel="noreferrer" className="underline">
            @userinfobot
          </a>
          .
        </CardDescription>
        <CardAction>
          {connected ? (
            <Badge variant="success">
              <CheckCircle2 /> Connected
            </Badge>
          ) : (
            <Badge variant="secondary">Not set</Badge>
          )}
        </CardAction>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        <FormField id="tg-token" label="Bot token" hint={connected ? "Saved (encrypted). Leave empty to keep it." : "Looks like 123456789:AA…"}>
          <Input id="tg-token" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
        </FormField>
        <FormField id="tg-chat" label="Your chat ID">
          <Input id="tg-chat" inputMode="numeric" value={chatId} onChange={(e) => setChatId(e.target.value)} />
        </FormField>
      </CardContent>
      <CardFooter className="gap-2">
        <Button
          disabled={pending || !chatId || (!connected && !token)}
          onClick={() =>
            startTransition(async () => {
              if (toastResult(await saveTelegram({ token, chatId }))) setToken("");
            })
          }
        >
          {pending && <Loader2 className="animate-spin" />} Save & send test
        </Button>
        {connected && (
          <Button variant="ghost" disabled={pending} onClick={() => startTransition(async () => void toastResult(await removeTelegram()))}>
            Disconnect
          </Button>
        )}
      </CardFooter>
    </Card>
  );
}

function DigestCard({ enabled: e, time: t, quietHours }: { enabled: boolean; time: string; quietHours: string | null }) {
  const [enabled, setEnabled] = useState(e);
  const [time, setTime] = useState(t);
  const [pending, startTransition] = useTransition();
  return (
    <Card>
      <CardHeader>
        <CardTitle>Morning digest</CardTitle>
        <CardDescription>
          One message each morning: what&apos;s due, overdue, meetings and drafts ready. Uses your timezone and the channels ticked for
          “Morning digest” below. Quiet hours {quietHours ? `(${quietHours}) ` : ""}are set in{" "}
          <Link href="/settings/hours" className="underline">
            Working hours
          </Link>
          .
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2 text-sm">
          <Switch checked={enabled} onCheckedChange={setEnabled} /> Send daily at
        </label>
        <Input type="time" aria-label="Digest time" className="w-32" value={time} onChange={(ev) => setTime(ev.target.value)} />
      </CardContent>
      <CardFooter className="gap-2">
        <Button disabled={pending} onClick={() => startTransition(async () => void toastResult(await saveDigest({ enabled, time })))}>
          Save
        </Button>
        <Button variant="outline" disabled={pending} onClick={() => startTransition(async () => void toastResult(await sendDigestNow()))}>
          Send one now
        </Button>
      </CardFooter>
    </Card>
  );
}

function PrefsCard({ initial }: { initial: Pref[] }) {
  const [prefs, setPrefs] = useState(initial);
  const [pending, startTransition] = useTransition();
  const toggle = (i: number, key: "inApp" | "push" | "telegram") => setPrefs((p) => p.map((x, j) => (j === i ? { ...x, [key]: !x[key] } : x)));
  return (
    <Card>
      <CardHeader>
        <CardTitle>What to notify me about</CardTitle>
      </CardHeader>
      <CardContent>
        <table className="w-full text-sm">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="pb-2 font-medium">Type</th>
              <th className="pb-2 text-center font-medium">In-app</th>
              <th className="pb-2 text-center font-medium">Push</th>
              <th className="pb-2 text-center font-medium">Telegram</th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {prefs.map((p, i) => (
              <tr key={p.type}>
                <td className="py-2">{p.label}</td>
                {(["inApp", "push", "telegram"] as const).map((k) => (
                  <td key={k} className="py-2 text-center">
                    <Checkbox aria-label={`${p.label} ${k}`} checked={p[k]} onCheckedChange={() => toggle(i, k)} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </CardContent>
      <CardFooter className="justify-end">
        <Button disabled={pending} onClick={() => startTransition(async () => void toastResult(await savePreferences(prefs)))}>
          {pending && <Loader2 className="animate-spin" />} Save preferences
        </Button>
      </CardFooter>
    </Card>
  );
}

export function NotificationSettings({
  vapidPublicKey,
  pushDevices,
  telegram,
  digest,
  quietHours,
  prefs,
}: {
  vapidPublicKey: string | null;
  pushDevices: number;
  telegram: { connected: boolean; chatId: string };
  digest: { enabled: boolean; time: string };
  quietHours: string | null;
  prefs: Pref[];
}) {
  return (
    <div className="grid gap-6">
      <div className="grid gap-6 xl:grid-cols-2">
        <TelegramCard {...telegram} />
        <PushCard vapidPublicKey={vapidPublicKey} devices={pushDevices} />
      </div>
      <DigestCard {...digest} quietHours={quietHours} />
      <PrefsCard initial={prefs} />
    </div>
  );
}
