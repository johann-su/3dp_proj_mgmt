"use client";

// One app's page: on the left what it is and can do, on the right its picture, the switch, the actions and the facts. Loosely after Jellyfin's plugin page.

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import {
  ArrowLeft,
  BookOpen,
  Check,
  ImageIcon,
  Minus,
  Pencil,
  RefreshCw,
  Server,
  ShieldAlert,
  Trash2,
} from "lucide-react";
import {
  applyAppUpdate,
  checkAppUpdate,
  deleteApp,
  refreshAppIcon,
  setAppEnabled,
  updateApp,
  updateAppSettings,
  type AppInput,
  type ManifestReview,
} from "../actions";
import { AppForm, toInput } from "../app-form";
import { NetworkValue, StatusValue } from "../app-status";
import { ManifestSettingsForm } from "./manifest-settings-form";
import { UpdateReview } from "./update-review";
import { APP_PERMISSIONS, type AppPermission } from "@/lib/apps/permissions";
import type { AppNetwork, Reachability } from "@/lib/apps/reachability";
import { formatDate } from "@/lib/format";
import { AppIcon } from "@/components/app-icon";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

export type AppDetailView = {
  id: string;
  name: string;
  description: string;
  icon: string | null;
  enabled: boolean;
  kind: "verified" | "third-party" | "manual";
  origin: string;
  startUrlTemplate: string | null;
  urlTemplate: string | null;
  extensions: string[];
  // Whether it answers the server, and the addresses it resolves to (../app-status.tsx).
  reachability: Promise<Reachability> | null;
  network: Promise<AppNetwork | null> | null;
  permissions: AppPermission[];
  declined: AppPermission[];
  // For apps from a manifest: its optional permissions and name, for the Edit dialog.
  offered: AppPermission[];
  manifestName: string | null;
  manifestUrl: string | null;
  manifestLink: string | null;
  publishedBySite: boolean;
  // The release the approved manifest describes, when it states one.
  version: string | null;
  license: string | null;
  source: string | null;
  homepage: string | null;
  docs: string | null;
  deploy: string | null;
  // For a verified app whose repository has a different manifest than the approved copy: the version it brings, if stated.
  update: { version: string | null } | null;
  addedBy: string | null;
  // ISO strings: dates cross the server/client boundary as text.
  createdAt: string;
  updatedAt: string;
};

const SOURCE_LABEL: Record<AppDetailView["kind"], string> = {
  verified: "Verified app",
  "third-party": "Third-party manifest",
  manual: "Added manually",
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="grid gap-3">
      <h2 className="text-sm font-semibold">{title}</h2>
      {children}
    </section>
  );
}

// A host name that wraps only at its dots, never mid-label ("scad.home.jhns.me", not "scad.home.jhns.m e").
function Host({ value }: { value: string }) {
  const parts = value.split(".");
  return (
    <span className="break-normal">
      {parts.map((part, i) => (
        <span key={i}>
          {part}
          {i < parts.length - 1 && (
            <>
              .<wbr />
            </>
          )}
        </span>
      ))}
    </span>
  );
}

// The update dialog's one-line summary: the version step when the manifests state one, otherwise where the new manifest comes from.
function updateSummary(review: ManifestReview | null, kind: AppDetailView["kind"]): string {
  const step = review?.changes?.find((c) => c.kind === "field" && c.field === "version");
  if (step?.kind === "field" && step.after) {
    return step.before ? `From version ${step.before} to ${step.after}.` : `To version ${step.after}.`;
  }
  return kind === "verified"
    ? "What changes in its manifest, as its repository has it now."
    : "What changes in its manifest since you approved it.";
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[5.5rem_1fr] gap-3 px-4 py-2.5">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="min-w-0 [overflow-wrap:anywhere]">{children}</dd>
    </div>
  );
}

function ExternalLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a className="underline underline-offset-2" href={href} target="_blank" rel="noopener noreferrer">
      {children}
    </a>
  );
}

export function AppDetail({ app }: { app: AppDetailView }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [update, setUpdate] = useState<ManifestReview | null>(null);
  const [editing, setEditing] = useState(false);

  async function run<T extends { error?: string }>(action: () => Promise<T>, success?: string): Promise<T | null> {
    setBusy(true);
    const res = await action().catch(() => ({ error: "Something went wrong" }) as T);
    setBusy(false);
    if (res.error) {
      toast.error(res.error);
      return null;
    }
    if (success) toast.success(success);
    router.refresh();
    return res;
  }

  async function handleCheckUpdate() {
    setBusy(true);
    const res = await checkAppUpdate(app.id).catch(() => ({ error: "Checking for an update failed" }));
    setBusy(false);
    if ("error" in res) return void toast.error(res.error);
    setUpdate(res);
  }

  async function handleApplyUpdate(optional: AppPermission[]) {
    if (!update) return;
    const done = await run(() => applyAppUpdate({ id: app.id, digest: update.digest, optional }), `${app.name} updated`);
    if (done) setUpdate(null);
  }

  async function handleSettings(name: string, optional: AppPermission[]) {
    const done = await run(() => updateAppSettings({ id: app.id, name, optional }), "Changes saved");
    if (done) setEditing(false);
  }

  async function handleEdit(input: AppInput) {
    const done = await run(() => updateApp(app.id, input), "Saved");
    if (done) setEditing(false);
    return done !== null;
  }

  async function handleRemove() {
    const done = await run(() => deleteApp(app.id), `${app.name} removed`);
    if (done) router.push("/settings/apps");
  }

  const manifestHost = app.manifestLink ? new URL(app.manifestLink).host : null;

  return (
    <div className="grid gap-6">
      <Link
        href="/settings/apps"
        className="inline-flex w-fit items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        Apps
      </Link>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_18rem]">
        <div className="grid min-w-0 content-start gap-8">
          <header className="grid gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-semibold">{app.name}</h1>
              {!app.enabled && <Badge variant="outline">Disabled</Badge>}
            </div>
            {app.description && <p className="leading-relaxed">{app.description}</p>}
          </header>

          {app.kind === "third-party" && (
            <p className="flex gap-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm">
              <ShieldAlert className="mt-0.5 size-4 shrink-0" />
              Third-party app, reviewed by nobody but you.
            </p>
          )}

          <Section title="What it can do">
            <ul className="grid gap-2.5">
              {app.permissions.map((p) => (
                <li key={p} className="flex items-start gap-2.5">
                  <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                  <span>{APP_PERMISSIONS[p].describe(app.extensions)}</span>
                </li>
              ))}
              {app.declined.map((p) => (
                <li key={p} className="flex items-start gap-2.5 text-muted-foreground">
                  <Minus className="mt-0.5 size-4 shrink-0" />
                  <span>
                    {APP_PERMISSIONS[p].describe(app.extensions)} <span className="text-xs">(offered, not approved)</span>
                  </span>
                </li>
              ))}
              {app.permissions.length === 0 && app.declined.length === 0 && (
                <li>Nothing beyond opening in a new tab: it gets no files and can&apos;t save.</li>
              )}
            </ul>
          </Section>

          <Section title="Where members find it">
            <ul className="grid gap-1.5">
              {app.startUrlTemplate && <li>On the Apps page, with an Open button</li>}
              {app.urlTemplate && (
                <li className="flex flex-wrap items-center gap-1.5">
                  In the download menu of
                  {app.extensions.map((ext) => (
                    <Badge key={ext} variant="secondary" className="font-mono text-[11px]">
                      {ext}
                    </Badge>
                  ))}
                  files
                </li>
              )}
            </ul>
          </Section>

          <Section title="Technical details">
            <dl className="grid gap-3 text-sm">
              {app.startUrlTemplate && (
                <div className="grid gap-1">
                  <dt className="text-muted-foreground">Start URL</dt>
                  <dd>
                    <code className="block break-all rounded-md bg-muted px-2 py-1.5 text-xs">{app.startUrlTemplate}</code>
                  </dd>
                </div>
              )}
              {app.urlTemplate && (
                <div className="grid gap-1">
                  <dt className="text-muted-foreground">Open-a-file URL</dt>
                  <dd>
                    <code className="block break-all rounded-md bg-muted px-2 py-1.5 text-xs">{app.urlTemplate}</code>
                  </dd>
                </div>
              )}
              {app.manifestLink && (
                <div className="grid gap-1">
                  <dt className="text-muted-foreground">Manifest</dt>
                  <dd>
                    <code className="block break-all rounded-md bg-muted px-2 py-1.5 text-xs">{app.manifestLink}</code>
                  </dd>
                </div>
              )}
            </dl>
          </Section>
        </div>

        <aside className="grid content-start gap-4">
          <div className="flex aspect-[4/3] items-center justify-center rounded-xl border bg-muted/50">
            <AppIcon name={app.name} icon={app.icon} className="size-24 rounded-3xl text-4xl" />
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border px-4 py-3">
            <span className="grid gap-0.5">
              <span className="text-sm font-medium">Enabled</span>
              <span className="text-xs text-muted-foreground">
                {app.enabled ? "Members can use it" : "Hidden, and can't fetch or save"}
              </span>
            </span>
            <Switch
              checked={app.enabled}
              disabled={busy}
              onCheckedChange={(on) => void run(() => setAppEnabled(app.id, on))}
            />
          </label>


          <div className="grid gap-2">
            {app.manifestUrl && (
              <Button
                variant={app.update ? "default" : "outline"}
                disabled={busy}
                onClick={() => void handleCheckUpdate()}
              >
                <RefreshCw className="size-4" />
                {app.update ? (app.update.version ? `Update to ${app.update.version}` : "Update available") : "Check for update"}
              </Button>
            )}
            <Button variant="outline" disabled={busy} onClick={() => setEditing(true)}>
              <Pencil className="size-4" />
              Edit
            </Button>
            <Button variant="outline" disabled={busy} onClick={() => void run(() => refreshAppIcon(app.id), "Icon updated")}>
              <ImageIcon className="size-4" />
              Refresh icon
            </Button>
            <AlertDialog>
              <AlertDialogTrigger asChild>
                <Button variant="destructive" disabled={busy}>
                  <Trash2 className="size-4" />
                  Remove
                </Button>
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>Remove {app.name}?</AlertDialogTitle>
                  <AlertDialogDescription>
                    It disappears from the Apps page and the file menus, and can no longer fetch files or
                    save, even from tabs that are open right now. Models and files it already saved stay.
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>Cancel</AlertDialogCancel>
                  <AlertDialogAction className={buttonVariants({ variant: "destructive" })} onClick={() => void handleRemove()}>
                    Remove app
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          </div>

          <dl className="divide-y rounded-lg border text-sm">
            <Fact label="Source">{SOURCE_LABEL[app.kind]}</Fact>
            {app.version && <Fact label="Version">{app.version}</Fact>}
            <Fact label="Runs on">
              <Host value={new URL(app.origin).host} />
            </Fact>
            <Fact label="Status">
              <StatusValue status={app.reachability} />
            </Fact>
            <Fact label="Address">
              <NetworkValue network={app.network} />
            </Fact>
            {app.docs && (
              <Fact label="Docs">
                <ExternalLink href={app.docs}>
                  <BookOpen className="mr-1 inline size-3.5 align-[-2px]" />
                  Documentation
                </ExternalLink>
              </Fact>
            )}
            {app.deploy && (
              <Fact label="Deploying">
                <ExternalLink href={app.deploy}>
                  <Server className="mr-1 inline size-3.5 align-[-2px]" />
                  How to deploy
                </ExternalLink>
              </Fact>
            )}
            {manifestHost && (
              <Fact label="Manifest">
                {app.kind === "verified" && app.manifestLink ? (
                  <ExternalLink href={app.manifestLink}>
                    <Host value={manifestHost} />
                  </ExternalLink>
                ) : app.publishedBySite ? (
                  "From the app's site"
                ) : (
                  <Host value={manifestHost} />
                )}
              </Fact>
            )}
            {app.license && <Fact label="Licence">{app.license}</Fact>}
            {app.source && (
              <Fact label="Source code">
                <ExternalLink href={app.source}>
                  <Host value={new URL(app.source).host} />
                </ExternalLink>
              </Fact>
            )}
            {app.homepage && (
              <Fact label="Homepage">
                <ExternalLink href={app.homepage}>
                  <Host value={new URL(app.homepage).host} />
                </ExternalLink>
              </Fact>
            )}
            <Fact label="Added">
              {formatDate(new Date(app.createdAt))}
              {app.addedBy && <> by {app.addedBy}</>}
            </Fact>
            <Fact label="Updated">{formatDate(new Date(app.updatedAt))}</Fact>
          </dl>
        </aside>
      </div>

      <Dialog open={update !== null} onOpenChange={(open) => !open && setUpdate(null)}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Update {app.name}</DialogTitle>
            <DialogDescription>{updateSummary(update, app.kind)}</DialogDescription>
          </DialogHeader>
          {update && (
            <UpdateReview
              key={update.digest}
              review={update}
              appName={app.name}
              busy={busy}
              onConfirm={(optional) => void handleApplyUpdate(optional)}
              onCancel={() => setUpdate(null)}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={editing} onOpenChange={setEditing}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Edit {app.name}</DialogTitle>
            {!app.manifestUrl && (
              <DialogDescription>
                Removing {"{returnUrl}"} from a URL also stops saves from launches already handed out.
              </DialogDescription>
            )}
          </DialogHeader>
          {app.manifestUrl && app.manifestName ? (
            <ManifestSettingsForm
              name={app.name}
              manifestName={app.manifestName}
              offered={app.offered}
              granted={app.permissions}
              extensions={app.extensions}
              busy={busy}
              onSave={(name, optional) => void handleSettings(name, optional)}
            />
          ) : (
            <AppForm initial={toInput(app)} submitLabel="Save" onSubmit={handleEdit} />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
