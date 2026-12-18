import type { Metadata } from "next";
import { Download, FileJson } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { backupDir, backupsAvailable, listBackups } from "@/lib/backup";
import { requireUserId } from "@/lib/session";
import { BackupButton } from "./backup-button";

export const metadata: Metadata = { title: "Backup & export" };

export default async function DataPage() {
  await requireUserId();
  const canBackup = backupsAvailable();
  const backups = canBackup ? await listBackups() : [];
  const keep = Number(process.env.BACKUP_KEEP ?? 14);

  return (
    <div className="grid gap-6">
      <Card>
        <CardHeader>
          <CardTitle>Export your data</CardTitle>
          <CardDescription>Your data is yours. Exports never include passwords, API keys or bot tokens.</CardDescription>
        </CardHeader>
        <CardFooter className="flex-wrap gap-2">
          <Button asChild>
            <a href="/api/export-all">
              <FileJson /> Export all data (JSON)
            </a>
          </Button>
          <Button variant="outline" asChild>
            <a href="/api/leads/export">
              <Download /> Leads (CSV)
            </a>
          </Button>
        </CardFooter>
      </Card>

      {canBackup ? (
      <Card>
        <CardHeader>
          <CardTitle>Database backups</CardTitle>
          <CardDescription>
            “Back up now” runs a full MongoDB backup (mongodump, gzipped) and keeps the newest {keep}. Files are
            saved on this machine in <code className="rounded bg-muted px-1 font-mono text-xs">{backupDir()}</code> — copy that folder
            somewhere safe (another drive or cloud folder) from time to time. Restore instructions are in the README.{" "}
            {process.env.BACKUP_ENCRYPTION_KEY
              ? "Backups are encrypted with BACKUP_ENCRYPTION_KEY — keep a copy of that key somewhere other than this server."
              : "Backups are not encrypted: set BACKUP_ENCRYPTION_KEY to encrypt them (recommended before copying them off this machine)."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          <ul className="divide-y text-sm">
            {backups.map((b) => (
              <li key={b.name} className="flex justify-between gap-3 py-1.5">
                <span className="font-mono text-xs">{b.name}</span>
                <span className="text-muted-foreground tabular-nums">{Math.max(1, Math.round(b.bytes / 1024))} KB</span>
              </li>
            ))}
            {backups.length === 0 && <li className="py-2 text-muted-foreground">No backups yet.</li>}
          </ul>
        </CardContent>
        <CardFooter>
          <BackupButton />
        </CardFooter>
      </Card>
      ) : (
        <Card>
          <CardHeader>
            <CardTitle>Database backups</CardTitle>
            <CardDescription>
              Backups aren’t available on this host (Vercel): the app’s filesystem is temporary, so a backup written
              there would be lost when the instance stops. Use your MongoDB Atlas cluster’s backup or snapshot feature
              instead — or <strong>Export all data</strong> above for a copy you keep.
            </CardDescription>
          </CardHeader>
        </Card>
      )}
    </div>
  );
}
