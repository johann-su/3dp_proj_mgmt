"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Blocks, ChevronDown, Pencil, RefreshCw, Trash2 } from "lucide-react";
import {
  applyAppUpdate,
  checkAppUpdate,
  createApp,
  deleteApp,
  setAppEnabled,
  updateApp,
  type AppInput,
  type ManifestReview,
} from "./actions";
import {
  ManifestInstall,
  ManifestReviewCard,
  PermissionBadges,
  type IncludedApp,
} from "./manifest-install";
import { APP_PERMISSIONS, derivePermissions, type AppPermission } from "@/lib/apps/permissions";
import {
  APP_PLACEHOLDERS,
  checkOpenTemplate,
  checkStartTemplate,
  MAX_DESCRIPTION_LENGTH,
  parseExtensionList,
  type TemplateCheck,
} from "@/lib/apps/template";
import { MODEL_EXTENSIONS } from "@/lib/file-kind";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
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

export type AppView = {
  id: string;
  name: string;
  description: string;
  startUrlTemplate: string | null;
  urlTemplate: string | null;
  origin: string;
  extensions: string[];
  enabled: boolean;
  startSavesBack: boolean;
  openSavesBack: boolean;
  permissions: AppPermission[];
  // Set when installed from a manifest; such apps change through Check for update, not the form.
  manifestUrl: string | null;
  // The manifest is served from the app's own site (false: GitHub or another host).
  publishedBySite: boolean;
  // Installed from a manifest that ships with print-vault.
  firstParty: boolean;
  license: string | null;
  source: string | null;
};

const EMPTY: AppInput = {
  name: "",
  description: "",
  startUrl: "",
  openUrl: "",
  extensions: ".3mf",
  enabled: true,
};

function toInput(app: AppView): AppInput {
  return {
    name: app.name,
    description: app.description,
    startUrl: app.startUrlTemplate ?? "",
    openUrl: app.urlTemplate ?? "",
    extensions: app.extensions.join(", ") || ".3mf",
    enabled: app.enabled,
  };
}

// The live verdict under a URL field: the pure check the server runs again on save.
function TemplateHint({
  check,
  savesBack,
  readOnly,
}: {
  check: TemplateCheck | null;
  savesBack: string;
  readOnly: string;
}) {
  if (!check) return null;
  if (!check.ok) return <p className="text-xs text-destructive">{check.error}</p>;
  return (
    <p className="text-xs text-muted-foreground">
      Opens on <code>{check.origin}</code>. {check.savesBack ? savesBack : readOnly}
    </p>
  );
}

// Add and edit share this form. It owns its field state; the parent remounts it (via `key`) to reset after saving.
function AppForm({
  initial,
  submitLabel,
  onSubmit,
}: {
  initial: AppInput;
  submitLabel: string;
  // Resolves true when saved, so the form can tell its parent to close or reset.
  onSubmit: (input: AppInput) => Promise<boolean>;
}) {
  // The add form and an edit dialog can be on the page together, so the label ids must be unique.
  const id = useId();
  const [values, setValues] = useState(initial);
  const [busy, setBusy] = useState(false);
  const set = (patch: Partial<AppInput>) => setValues((v) => ({ ...v, ...patch }));

  const start = values.startUrl.trim() ? checkStartTemplate(values.startUrl) : null;
  const open = values.openUrl.trim() ? checkOpenTemplate(values.openUrl) : null;
  const extensions = open && values.extensions.trim() ? parseExtensionList(values.extensions) : null;
  // What the app may do follows from its URLs (derivePermissions): shown so the admin sees what they are allowing.
  const derived = derivePermissions({
    startUrlTemplate: start?.ok ? start.template : null,
    urlTemplate: open?.ok ? open.template : null,
  });

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    await onSubmit(values);
    setBusy(false);
  }

  return (
    <form onSubmit={handleSubmit} className="grid gap-4">
      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-name`}>Name</Label>
        <Input
          id={`${id}-name`}
          value={values.name}
          onChange={(e) => set({ name: e.target.value })}
          placeholder="ScanRuler"
          maxLength={60}
          required
        />
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-description`}>Description</Label>
        <Textarea
          id={`${id}-description`}
          value={values.description}
          onChange={(e) => set({ description: e.target.value })}
          placeholder="What it does, and how its results get into the catalog"
          maxLength={MAX_DESCRIPTION_LENGTH}
          rows={2}
        />
        <p className="text-xs text-muted-foreground">Shown on the Apps page.</p>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-start`}>Start URL</Label>
        <Input
          id={`${id}-start`}
          value={values.startUrl}
          onChange={(e) => set({ startUrl: e.target.value })}
          placeholder="https://tool.example.com/#save={returnUrl}"
          className="font-mono text-xs"
        />
        {start ? (
          <TemplateHint
            check={start}
            savesBack="Its first save creates a new model; later saves are versions of it."
            readOnly="A plain link: members add what they make with New model."
          />
        ) : (
          <p className="text-xs text-muted-foreground">
            Behind the Open button on the Apps page. Leave empty if the app only works on a file.
          </p>
        )}
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-open`}>Open-a-file URL</Label>
        <Input
          id={`${id}-open`}
          value={values.openUrl}
          onChange={(e) => set({ openUrl: e.target.value })}
          placeholder="https://tool.example.com/?open={fileUrl}"
          className="font-mono text-xs"
        />
        {open ? (
          <TemplateHint
            check={open}
            savesBack="Can save files onto the model the file belongs to."
            readOnly="Results come back as ordinary uploads."
          />
        ) : (
          <p className="text-xs text-muted-foreground">
            Behind “Open in {values.name.trim() || "…"}” on matching model files. Leave empty if the
            app doesn&apos;t take a file.
          </p>
        )}
        <details className="text-xs text-muted-foreground">
          <summary className="cursor-pointer select-none">Placeholders</summary>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
            {Object.entries(APP_PLACEHOLDERS).map(([name, description]) => (
              <div key={name} className="contents">
                <dt>
                  <code>{`{${name}}`}</code>
                </dt>
                <dd>{description}</dd>
              </div>
            ))}
          </dl>
          <p className="mt-2">
            The start URL can only use <code>{"{returnUrl}"}</code>: there is no file yet. Values
            are URL-encoded and may only go in the path, query or fragment; both URLs must be on the
            same site.
          </p>
        </details>
      </div>

      {open && (
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-extensions`}>Opens</Label>
          <Input
            id={`${id}-extensions`}
            value={values.extensions}
            onChange={(e) => set({ extensions: e.target.value })}
            placeholder=".3mf, .step"
            required
          />
          {extensions && !extensions.ok ? (
            <p className="text-xs text-destructive">{extensions.error}</p>
          ) : (
            <p className="text-xs text-muted-foreground">
              File types that offer this app, from {MODEL_EXTENSIONS.join(", ")}.
            </p>
          )}
        </div>
      )}

      {(start?.ok || open?.ok) && (
        <div className="grid gap-1 text-xs text-muted-foreground">
          <span>It will be able to:</span>
          <ul className="list-disc pl-5">
            {derived.map((p) => (
              <li key={p}>{APP_PERMISSIONS[p].describe(extensions?.ok ? extensions.extensions : [])}</li>
            ))}
            {derived.length === 0 && <li>Nothing beyond opening in a new tab</li>}
          </ul>
        </div>
      )}

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={values.enabled}
          onChange={(e) => set({ enabled: e.target.checked })}
          className="size-4 accent-primary"
        />
        Enabled
      </label>

      <div>
        <Button type="submit" disabled={busy}>
          {submitLabel}
        </Button>
      </div>
    </form>
  );
}

function AppRow({ app }: { app: AppView }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  // Check for update (manifest apps): the review shown in the dialog.
  const [update, setUpdate] = useState<ManifestReview | null>(null);

  async function handleCheckUpdate() {
    setBusy(true);
    const res = await checkAppUpdate(app.id).catch(() => ({ error: "Checking for an update failed" }));
    setBusy(false);
    if ("error" in res) return void toast.error(res.error);
    setUpdate(res);
  }

  async function handleApplyUpdate(optional: AppPermission[], name: string) {
    if (!update) return;
    setBusy(true);
    const res = await applyAppUpdate({ id: app.id, digest: update.digest, optional, name });
    setBusy(false);
    if (res.error) return void toast.error(res.error);
    toast.success(`${name.trim() || update.manifest.name} updated`);
    setUpdate(null);
    router.refresh();
  }

  async function handleUpdate(input: AppInput) {
    const res = await updateApp(app.id, input);
    if (res.error) {
      toast.error(res.error);
      return false;
    }
    toast.success(`${input.name.trim()} saved`);
    setEditing(false);
    router.refresh();
    return true;
  }

  async function handleToggle() {
    setBusy(true);
    const res = await setAppEnabled(app.id, !app.enabled);
    setBusy(false);
    if (res.error) return void toast.error(res.error);
    router.refresh();
  }

  async function handleDelete() {
    setBusy(true);
    const res = await deleteApp(app.id);
    setBusy(false);
    if (res.error) return void toast.error(res.error);
    toast.success(`${app.name} removed`);
    router.refresh();
  }

  return (
    <Card>
      <CardContent className="flex items-start gap-3 py-4">
        <Blocks className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
        <div className="min-w-0 flex-1 grid gap-1.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="truncate text-sm font-medium">{app.name}</span>
            {!app.enabled && <Badge variant="outline">Disabled</Badge>}
            <Badge variant="outline">
              {!app.manifestUrl
                ? "Added manually"
                : app.firstParty
                  ? "Included with Print Vault"
                  : app.publishedBySite
                  ? "Manifest from its site"
                  : `Manifest on ${new URL(app.manifestUrl).host}`}
            </Badge>
          </div>
          {app.description && (
            <p className="text-xs text-muted-foreground">{app.description}</p>
          )}
          <div className="flex flex-wrap gap-1">
            {app.permissions.length > 0 ? (
              <PermissionBadges permissions={app.permissions} />
            ) : (
              <span className="text-xs text-muted-foreground">No permissions: a plain link</span>
            )}
          </div>
          {app.manifestUrl && (
            <span className="truncate text-xs text-muted-foreground" title={app.manifestUrl}>
              {app.origin}
              {app.license && <> · {app.license}</>}
              {app.source && (
                <>
                  {" · "}
                  <a className="underline" href={app.source} target="_blank" rel="noopener noreferrer">
                    Source
                  </a>
                </>
              )}
            </span>
          )}
          {app.startUrlTemplate && (
            <code className="truncate text-xs text-muted-foreground" title={app.startUrlTemplate}>
              Start: {app.startUrlTemplate}
            </code>
          )}
          {app.urlTemplate && (
            <>
              <code className="truncate text-xs text-muted-foreground" title={app.urlTemplate}>
                Open: {app.urlTemplate}
              </code>
              <div className="flex flex-wrap gap-1">
                {app.extensions.map((ext) => (
                  <Badge key={ext} variant="outline" className="font-mono text-[11px]">
                    {ext}
                  </Badge>
                ))}
              </div>
            </>
          )}
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={handleToggle}>
            {app.enabled ? "Disable" : "Enable"}
          </Button>
          {app.manifestUrl ? (
            <Dialog open={update !== null} onOpenChange={(open) => !open && setUpdate(null)}>
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void handleCheckUpdate()}>
                <RefreshCw className="size-4" />
                Check for update
              </Button>
              <DialogContent className="max-h-[90svh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Update {app.name}</DialogTitle>
                  <DialogDescription>
                    The manifest as the app publishes it now, against what you approved.
                  </DialogDescription>
                </DialogHeader>
                {update && (
                  <ManifestReviewCard
                    key={update.digest}
                    review={update}
                    mode="update"
                    busy={busy}
                    onConfirm={(optional, name) => void handleApplyUpdate(optional, name)}
                    onCancel={() => setUpdate(null)}
                  />
                )}
              </DialogContent>
            </Dialog>
          ) : (
            <Dialog open={editing} onOpenChange={setEditing}>
              <DialogTrigger asChild>
                <Button variant="outline" size="sm" disabled={busy}>
                  <Pencil className="size-4" />
                  Edit
                </Button>
              </DialogTrigger>
              <DialogContent className="max-h-[90svh] overflow-y-auto">
                <DialogHeader>
                  <DialogTitle>Edit {app.name}</DialogTitle>
                  <DialogDescription>
                    Changes apply to the next launch. Removing <code>{"{returnUrl}"}</code> from a URL,
                    or disabling the app, also stops saves from launches already handed out.
                  </DialogDescription>
                </DialogHeader>
                <AppForm initial={toInput(app)} submitLabel="Save" onSubmit={handleUpdate} />
              </DialogContent>
            </Dialog>
          )}
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={busy}>
                <Trash2 className="size-4" />
                Remove
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Remove {app.name}?</AlertDialogTitle>
                <AlertDialogDescription>
                  It disappears from the Apps page and the file menus, and it can no longer fetch
                  files or save to the catalog, even from tabs that are open right now. Models and
                  files it already saved stay.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  className={buttonVariants({ variant: "destructive" })}
                  onClick={handleDelete}
                >
                  Remove app
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </CardContent>
    </Card>
  );
}

export function AppsSettings({ apps, included }: { apps: AppView[]; included: IncludedApp[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<{ key: number; initial: AppInput }>({
    key: 0,
    initial: EMPTY,
  });
  const reset = (initial: AppInput) => setDraft((d) => ({ key: d.key + 1, initial }));
  // The manual form is the fallback for apps without a manifest, so it starts collapsed.
  const [manualOpen, setManualOpen] = useState(false);

  async function handleCreate(input: AppInput) {
    const res = await createApp(input);
    if (res.error) {
      toast.error(res.error);
      return false;
    }
    toast.success(`${input.name.trim()} added`);
    reset(EMPTY);
    setManualOpen(false);
    router.refresh();
    return true;
  }

  return (
    <div className="space-y-8">
      <section className="grid gap-2">
        {apps.length === 0 ? (
          <p className="text-sm text-muted-foreground">No apps yet.</p>
        ) : (
          apps.map((app) => <AppRow key={app.id} app={app} />)
        )}
      </section>

      <section>
        <h2 className="text-sm font-semibold mb-1">Install an app</h2>
        <p className="text-xs text-muted-foreground mb-2">
          From a manifest: one that ships with Print Vault, or a third-party one from its publisher. You
          review what the app may do before anything is stored.
        </p>
        <Card>
          <CardContent className="py-5">
            <ManifestInstall included={included} />
          </CardContent>
        </Card>
      </section>

      <Collapsible open={manualOpen} onOpenChange={setManualOpen} asChild>
        <section>
          <CollapsibleTrigger className="group -m-2 flex w-full items-start gap-2 rounded-md p-2 text-left outline-hidden focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronDown
              className={cn(
                "mt-0.5 size-4 shrink-0 text-muted-foreground transition-transform",
                !manualOpen && "-rotate-90",
              )}
            />
            <span className="grid gap-1">
              <span className="text-sm font-semibold">Add an app manually</span>
              <span className="text-xs text-muted-foreground">
                For apps without a manifest. What it may do follows from the URLs you enter.
              </span>
            </span>
          </CollapsibleTrigger>
          {/* Kept mounted while collapsed so a half-filled form survives closing it. */}
          <CollapsibleContent forceMount className="mt-2 data-[state=closed]:hidden">
            <Card>
              <CardContent className="grid gap-4 py-5">
                <AppForm
                  key={draft.key}
                  initial={draft.initial}
                  submitLabel="Add app"
                  onSubmit={handleCreate}
                />
              </CardContent>
            </Card>
          </CollapsibleContent>
        </section>
      </Collapsible>
    </div>
  );
}
