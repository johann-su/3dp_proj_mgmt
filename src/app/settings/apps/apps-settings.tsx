"use client";

import { useId, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Blocks, Pencil, Trash2 } from "lucide-react";
import { createApp, deleteApp, updateApp, type AppInput } from "./actions";
import {
  APP_PLACEHOLDERS,
  APP_PRESETS,
  checkUrlTemplate,
  parseExtensionList,
} from "@/lib/apps/template";
import { MODEL_EXTENSIONS } from "@/lib/file-kind";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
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
  urlTemplate: string;
  origin: string;
  extensions: string[];
  enabled: boolean;
  savesBack: boolean;
};

const EMPTY: AppInput = { name: "", urlTemplate: "", extensions: ".3mf", enabled: true };

// Add and edit share this form. It owns its field state; the parent remounts it (via `key`) to load a preset or reset after saving.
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

  // The same pure checks the server runs, so an admin sees what the template will do before saving.
  const template = values.urlTemplate.trim() ? checkUrlTemplate(values.urlTemplate) : null;
  const extensions = values.extensions.trim() ? parseExtensionList(values.extensions) : null;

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
        <p className="text-xs text-muted-foreground">Shown as “Open in {values.name.trim() || "…"}”.</p>
      </div>

      <div className="grid gap-1.5">
        <Label htmlFor={`${id}-url`}>URL</Label>
        <Input
          id={`${id}-url`}
          value={values.urlTemplate}
          onChange={(e) => set({ urlTemplate: e.target.value })}
          placeholder="https://tool.example.com/?open={fileUrl}"
          className="font-mono text-xs"
          required
        />
        {template && !template.ok && (
          <p className="text-xs text-destructive">{template.error}</p>
        )}
        {template?.ok && (
          <p className="text-xs text-muted-foreground">
            Opens on <code>{template.origin}</code>.{" "}
            {template.savesBack
              ? "Can save files back onto the model."
              : "Read-only: results come back as ordinary uploads."}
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
          <p className="mt-2">Values are URL-encoded and may only go in the path, query or fragment.</p>
        </details>
      </div>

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
    const res = await updateApp(app.id, {
      name: app.name,
      urlTemplate: app.urlTemplate,
      extensions: app.extensions.join(", "),
      enabled: !app.enabled,
    });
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
            {app.savesBack && <Badge variant="secondary">Saves back</Badge>}
          </div>
          <div className="flex flex-wrap gap-1">
            {app.extensions.map((ext) => (
              <Badge key={ext} variant="outline" className="font-mono text-[11px]">
                {ext}
              </Badge>
            ))}
          </div>
          <code className="truncate text-xs text-muted-foreground" title={app.urlTemplate}>
            {app.urlTemplate}
          </code>
        </div>
        <div className="flex shrink-0 gap-2">
          <Button variant="outline" size="sm" disabled={busy} onClick={handleToggle}>
            {app.enabled ? "Disable" : "Enable"}
          </Button>
          <Dialog open={editing} onOpenChange={setEditing}>
            <DialogTrigger asChild>
              <Button variant="outline" size="sm" disabled={busy}>
                <Pencil className="size-4" />
                Edit
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Edit {app.name}</DialogTitle>
                <DialogDescription>
                  Changes apply to the next link a member opens. Removing{" "}
                  <code>{"{returnUrl}"}</code> or disabling the app also stops
                  saves from links already handed out.
                </DialogDescription>
              </DialogHeader>
              <AppForm
                initial={{
                  name: app.name,
                  urlTemplate: app.urlTemplate,
                  extensions: app.extensions.join(", "),
                  enabled: app.enabled,
                }}
                submitLabel="Save"
                onSubmit={handleUpdate}
              />
            </DialogContent>
          </Dialog>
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
                  Members lose the “Open in {app.name}” entry, and the app can no
                  longer fetch files or save to models, even from tabs that are
                  open right now. Files it already saved stay on their models.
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

export function AppsSettings({ apps }: { apps: AppView[] }) {
  const router = useRouter();
  const [draft, setDraft] = useState<{ key: number; initial: AppInput }>({
    key: 0,
    initial: EMPTY,
  });
  const reset = (initial: AppInput) => setDraft((d) => ({ key: d.key + 1, initial }));

  async function handleCreate(input: AppInput) {
    const res = await createApp(input);
    if (res.error) {
      toast.error(res.error);
      return false;
    }
    toast.success(`${input.name.trim()} added`);
    reset(EMPTY);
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
        <h2 className="text-sm font-semibold mb-2">Add an app</h2>
        <Card>
          <CardContent className="grid gap-4 py-5">
            <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              Start from:
              {APP_PRESETS.map((preset) => (
                <Button
                  key={preset.name}
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    reset({
                      name: preset.name,
                      urlTemplate: preset.urlTemplate,
                      extensions: preset.extensions.join(", "),
                      enabled: true,
                    })
                  }
                >
                  {preset.name}
                </Button>
              ))}
            </div>
            <AppForm
              key={draft.key}
              initial={draft.initial}
              submitLabel="Add app"
              onSubmit={handleCreate}
            />
          </CardContent>
        </Card>
      </section>
    </div>
  );
}
