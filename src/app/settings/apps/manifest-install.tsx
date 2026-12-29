"use client";

// Installing an app from the manifest it publishes, and reviewing an update to one: what the admin is shown before anything is stored. The review is the point of the manifest: each permission in plain words, optional ones to decline, and on an update what would widen. See src/lib/apps/manifest.ts.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Check, TriangleAlert } from "lucide-react";
import { installAppFromManifest, previewAppManifest, type ManifestReview } from "./actions";
import { APP_PERMISSIONS, type AppPermission } from "@/lib/apps/permissions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

// Short labels, for app rows and cards.
export function PermissionBadges({ permissions }: { permissions: readonly AppPermission[] }) {
  return (
    <>
      {permissions.map((p) => (
        <Badge key={p} variant="secondary" title={p}>
          {APP_PERMISSIONS[p].label}
        </Badge>
      ))}
    </>
  );
}

// Owns the optional-permission choice; the parent remounts it (via `key`) for each new review.
export function ManifestReviewCard({
  review,
  mode,
  busy,
  onConfirm,
  onCancel,
}: {
  review: ManifestReview;
  mode: "install" | "update";
  busy: boolean;
  onConfirm: (optional: AppPermission[]) => void;
  onCancel: () => void;
}) {
  const m = review.manifest;
  const [optional, setOptional] = useState<AppPermission[]>(review.approvedOptional ?? []);
  const toggle = (p: AppPermission, on: boolean) =>
    setOptional((prev) => (on ? [...new Set([...prev, p])] : prev.filter((x) => x !== p)));
  const wider = review.diff?.wider ?? [];
  const other = review.diff?.other ?? [];

  return (
    <div className="grid gap-4">
      <div className="flex items-start gap-3">
        <div
          aria-hidden
          className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-base font-semibold"
        >
          {m.name.charAt(0).toUpperCase()}
        </div>
        <div className="min-w-0 grid gap-1">
          <span className="font-medium">{m.name}</span>
          <span className="text-xs text-muted-foreground">
            Runs on <code>{m.origin}</code>
            {m.license && <> · {m.license}</>}
            {m.source && (
              <>
                {" · "}
                <a className="underline" href={m.source} target="_blank" rel="noopener noreferrer">
                  Source
                </a>
              </>
            )}
            {m.homepage && (
              <>
                {" · "}
                <a className="underline" href={m.homepage} target="_blank" rel="noopener noreferrer">
                  Homepage
                </a>
              </>
            )}
          </span>
          {m.description && <p className="text-sm text-muted-foreground">{m.description}</p>}
        </div>
      </div>

      {mode === "update" && (
        <div className="grid gap-1.5 text-sm">
          {review.unchanged && wider.length === 0 && other.length === 0 ? (
            <p className="text-muted-foreground">No changes since you approved it. You can still change the optional permissions.</p>
          ) : (
            <>
              {wider.length > 0 && (
                <div className="grid gap-1 rounded-md border border-amber-500/40 bg-amber-500/10 p-3">
                  <p className="flex items-center gap-1.5 font-medium">
                    <TriangleAlert className="size-4" />
                    Needs your approval
                  </p>
                  <ul className="list-disc pl-5 text-muted-foreground">
                    {wider.map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}
              {other.length > 0 && (
                <ul className="list-disc pl-5 text-muted-foreground">
                  {other.map((line) => (
                    <li key={line}>{line}</li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}

      <div className="grid gap-2">
        <p className="text-sm font-medium">It will be able to</p>
        {m.required.length === 0 && m.optional.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Nothing beyond opening in a new tab: it gets no files and can&apos;t save.
          </p>
        )}
        <ul className="grid gap-2">
          {m.required.map((p) => (
            <li key={p} className="flex items-start gap-2 text-sm">
              <Check className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
              <span>
                {APP_PERMISSIONS[p].describe(m.extensions)}
                <span className="ml-1 text-xs text-muted-foreground">(required)</span>
              </span>
            </li>
          ))}
          {m.optional.map((p) => (
            <li key={p}>
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={optional.includes(p)}
                  onChange={(e) => toggle(p, e.target.checked)}
                  className="mt-0.5 size-4 accent-primary"
                />
                <span>
                  {APP_PERMISSIONS[p].describe(m.extensions)}
                  <span className="ml-1 text-xs text-muted-foreground">(optional)</span>
                </span>
              </label>
            </li>
          ))}
          {m.unavailable.map((p) => (
            <li key={p} className="flex items-start gap-2 text-sm text-muted-foreground line-through">
              <span className="size-4 shrink-0" />
              {APP_PERMISSIONS[p].describe(m.extensions)}
              <span className="ml-1 text-xs no-underline">(not offered by this catalog yet)</span>
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Everything happens as the member who opened it, only after they click, and it never gets to
          delete, trash or share anything.
        </p>
      </div>

      <details className="text-xs text-muted-foreground">
        <summary className="cursor-pointer select-none">Technical details</summary>
        <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 break-all">
          <dt>Manifest</dt>
          <dd>
            <code>{m.manifestUrl}</code>
          </dd>
          {m.startUrlTemplate && (
            <>
              <dt>Start URL</dt>
              <dd>
                <code>{m.startUrlTemplate}</code>
              </dd>
            </>
          )}
          {m.urlTemplate && (
            <>
              <dt>Open URL</dt>
              <dd>
                <code>{m.urlTemplate}</code>
              </dd>
            </>
          )}
        </dl>
      </details>

      <div className="flex gap-2">
        <Button disabled={busy} onClick={() => onConfirm(optional)}>
          {mode === "install" ? "Install" : wider.length > 0 ? "Approve and update" : "Update"}
        </Button>
        <Button variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export function ManifestInstall() {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<ManifestReview | null>(null);

  async function lookUp(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError(null);
    setReview(null);
    const res = await previewAppManifest(url).catch(() => ({ error: "Looking up the manifest failed" }));
    setBusy(false);
    if ("error" in res) setError(res.error);
    else setReview(res);
  }

  async function install(optional: AppPermission[]) {
    if (!review) return;
    setBusy(true);
    const res = await installAppFromManifest({
      manifestUrl: review.manifest.manifestUrl,
      digest: review.digest,
      optional,
    });
    setBusy(false);
    if (res.error) return void toast.error(res.error);
    toast.success(`${review.manifest.name} installed`);
    setReview(null);
    setUrl("");
    router.refresh();
  }

  return (
    <div className="grid gap-4">
      <form onSubmit={lookUp} className="grid gap-1.5">
        <Label htmlFor="manifest-url">App address</Label>
        <div className="flex gap-2">
          <Input
            id="manifest-url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://scad.example.com"
            required
          />
          <Button type="submit" variant="outline" disabled={busy || !url.trim()}>
            {busy && !review ? "Looking up…" : "Look up"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          The app&apos;s own address, or its manifest&apos;s. Print Vault reads{" "}
          <code>print-vault-app.json</code> from the app&apos;s folder or{" "}
          <code>/.well-known/</code>, and shows you what the app asks for before installing.
        </p>
        {error && <p className="text-xs text-destructive">{error}</p>}
      </form>
      {review && (
        <div className="rounded-md border p-4">
          <ManifestReviewCard
            key={review.digest}
            review={review}
            mode="install"
            busy={busy}
            onConfirm={(optional) => void install(optional)}
            onCancel={() => setReview(null)}
          />
        </div>
      )}
    </div>
  );
}
