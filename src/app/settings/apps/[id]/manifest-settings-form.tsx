"use client";

// Edit for an app installed from a manifest: what an admin decides about it here, apart from updates. Its name in this catalog, and which of the manifest's optional permissions it holds. The URLs and required permissions come from the approved manifest and change only through an update.

import { useState } from "react";
import { APP_PERMISSIONS, type AppPermission } from "@/lib/apps/permissions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

export function ManifestSettingsForm({
  name: initialName,
  manifestName,
  offered,
  granted,
  extensions,
  busy,
  onSave,
}: {
  name: string;
  manifestName: string;
  // The approved manifest's optional permissions, and which of them the app holds now.
  offered: AppPermission[];
  granted: AppPermission[];
  extensions: string[];
  busy: boolean;
  onSave: (name: string, optional: AppPermission[]) => void;
}) {
  const [name, setName] = useState(initialName);
  const [optional, setOptional] = useState<AppPermission[]>(offered.filter((p) => granted.includes(p)));

  return (
    <form
      className="grid gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(name, optional);
      }}
    >
      <div className="grid gap-1.5">
        <Label htmlFor="app-name">Name in this catalog</Label>
        <Input id="app-name" value={name} onChange={(e) => setName(e.target.value)} placeholder={manifestName} maxLength={60} />
        <p className="text-sm text-muted-foreground">Left empty, it uses the manifest&apos;s name, {manifestName}.</p>
      </div>

      {offered.length > 0 && (
        <fieldset className="grid gap-3">
          <legend className="mb-3 text-sm font-semibold">Optional permissions</legend>
          {offered.map((p) => (
            <label key={p} className="flex cursor-pointer items-start gap-2.5 text-sm">
              <input
                type="checkbox"
                checked={optional.includes(p)}
                onChange={(e) =>
                  setOptional((prev) => (e.target.checked ? [...new Set([...prev, p])] : prev.filter((x) => x !== p)))
                }
                className="mt-0.5 size-4 shrink-0 accent-primary"
              />
              {APP_PERMISSIONS[p].describe(extensions)}
            </label>
          ))}
        </fieldset>
      )}

      <div className="flex justify-end">
        <Button type="submit" disabled={busy}>
          Save changes
        </Button>
      </div>
    </form>
  );
}
