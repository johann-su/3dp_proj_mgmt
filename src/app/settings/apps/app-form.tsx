"use client";

// The manual app form (apps without a manifest): add in the Add app dialog, edit on an app's page. What the app may do follows from its URLs (derivePermissions) and is shown as the admin types.

import { useId, useState } from "react";
import type { AppInput } from "./actions";
import {
  APP_PLACEHOLDERS,
  checkOpenTemplate,
  checkStartTemplate,
  MAX_DESCRIPTION_LENGTH,
  parseExtensionList,
  type TemplateCheck,
} from "@/lib/apps/template";
import { APP_PERMISSIONS, derivePermissions } from "@/lib/apps/permissions";
import { MODEL_EXTENSIONS } from "@/lib/file-kind";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

export const EMPTY_APP: AppInput = {
  name: "",
  description: "",
  startUrl: "",
  openUrl: "",
  extensions: ".3mf",
  enabled: true,
};

// The form's fields for an existing manual app.
export function toInput(app: {
  name: string;
  description: string;
  startUrlTemplate: string | null;
  urlTemplate: string | null;
  extensions: string[];
  enabled: boolean;
}): AppInput {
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
export function AppForm({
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
