"use client";

// Installing an app from the manifest it publishes, and reviewing an update to one: what the admin is shown before anything is stored. The review is the point of the manifest: each permission in plain words, optional ones to decline, and on an update what would widen. See src/lib/apps/manifest.ts.

import { Fragment, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { BadgeCheck, Check, ShieldAlert, TriangleAlert } from "lucide-react";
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

// Owns the name and the optional-permission choice; the parent remounts it (via `key`) for each new review.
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
  onConfirm: (optional: AppPermission[], name: string) => void;
  onCancel: () => void;
}) {
  const m = review.manifest;
  const [optional, setOptional] = useState<AppPermission[]>(review.approvedOptional ?? []);
  const [name, setName] = useState(review.suggestedName);
  const manifestHost = new URL(m.manifestUrl).host;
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

      {m.firstParty ? (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <BadgeCheck className="mt-0.5 size-4 shrink-0" />
          <span>
            Included with Print Vault: this manifest ships with the catalog and was reviewed by its
            maintainers.{" "}
            {m.manifestUrl.includes("@")
              ? `You run the app yourself, at ${new URL(m.origin).host}.`
              : `The app itself runs on ${new URL(m.origin).host}, under its own terms.`}
          </span>
        </p>
      ) : (
        <div className="grid gap-1.5 rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-xs">
          <p className="flex items-center gap-1.5 font-medium">
            <ShieldAlert className="size-4 shrink-0" />
            Third-party app
          </p>
          <p>
            This manifest doesn&apos;t ship with Print Vault, and nobody has reviewed it for you. The
            app gets the files members open in it, and with the save permissions it creates and changes
            models in their names. Print Vault holds it to the permissions you approve and every save
            can be undone in the model&apos;s history, but it can&apos;t see what the app does with the
            files it receives, or whether the app changes after you install it. Only install apps whose
            publisher you trust.
          </p>
          <p className="text-muted-foreground">
            {m.publishedBySite ? (
              <>
                Published on the app&apos;s own site, so it comes from whoever runs{" "}
                <code>{new URL(m.origin).host}</code>.
              </>
            ) : (
              <>
                Published on <code>{manifestHost}</code>, not on the app&apos;s site (
                <code>{new URL(m.origin).host}</code>), so anyone could have written it.
              </>
            )}
          </p>
        </div>
      )}

      <div className="grid gap-1.5">
        <Label htmlFor={`name-${review.digest}`}>Name in this catalog</Label>
        <Input
          id={`name-${review.digest}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={m.name}
          maxLength={60}
        />
        <p className="text-xs text-muted-foreground">
          Shown on the Apps page and as “Open in {name.trim() || m.name}”.
        </p>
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
        <Button disabled={busy} onClick={() => onConfirm(optional, name)}>
          {mode === "install" ? "Install" : wider.length > 0 ? "Approve and update" : "Update"}
        </Button>
        <Button variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

// An app whose manifest ships with print-vault (src/lib/apps/first-party/). `needsAddress`: it is self-hosted, so installing asks where it runs.
export type IncludedApp = {
  url: string;
  name: string;
  description: string;
  installed: boolean;
  needsAddress: boolean;
};

export function ManifestInstall({ included }: { included: IncludedApp[] }) {
  const router = useRouter();
  const [url, setUrl] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<ManifestReview | null>(null);
  // The included self-hosted app whose address is being asked for, and the address typed so far.
  const [addressFor, setAddressFor] = useState<string | null>(null);
  const [address, setAddress] = useState("");

  // Both kinds go through the same preview: a first-party one by its `first-party:<id>` address.
  async function load(address: string) {
    setBusy(true);
    setError(null);
    setReview(null);
    const res = await previewAppManifest(address).catch(() => ({ error: "Looking up the manifest failed" }));
    setBusy(false);
    if ("error" in res) setError(res.error);
    else setReview(res);
  }

  function lookUp(e: React.FormEvent) {
    e.preventDefault();
    void load(url);
  }

  async function install(optional: AppPermission[], name: string) {
    if (!review) return;
    setBusy(true);
    const res = await installAppFromManifest({
      manifestUrl: review.manifest.manifestUrl,
      digest: review.digest,
      optional,
      name,
    });
    setBusy(false);
    if (res.error) return void toast.error(res.error);
    toast.success(`${name.trim() || review.manifest.name} installed`);
    setReview(null);
    setUrl("");
    setAddressFor(null);
    setAddress("");
    router.refresh();
  }

  return (
    <div className="grid gap-4">
      {included.length > 0 && (
        <div className="grid gap-2">
          <p className="text-sm font-medium">Included with Print Vault</p>
          <ul className="grid gap-2">
            {included.map((app) => (
              <Fragment key={app.url}>
                <li className="flex items-start gap-3 rounded-md border p-3">
                  <div className="min-w-0 flex-1 grid gap-0.5">
                    <span className="text-sm font-medium">{app.name}</span>
                    <span className="text-xs text-muted-foreground">{app.description}</span>
                  </div>
                  {app.installed ? (
                    <Badge variant="outline">Installed</Badge>
                  ) : (
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        app.needsAddress
                          ? setAddressFor(addressFor === app.url ? null : app.url)
                          : void load(app.url)
                      }
                    >
                      Review
                    </Button>
                  )}
                </li>
                {addressFor === app.url && (
                  <li>
                    <form
                      className="grid gap-1.5 rounded-md border border-dashed p-3"
                      onSubmit={(e) => {
                        e.preventDefault();
                        void load(`${app.url}@${address.trim()}`);
                      }}
                    >
                      <Label htmlFor={`address-${app.url}`}>Where do you run {app.name}?</Label>
                      <div className="flex gap-2">
                        <Input
                          id={`address-${app.url}`}
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="https://scad.example.com/ or http://192.168.1.20:8080/"
                          className="font-mono text-xs"
                          required
                        />
                        <Button type="submit" variant="outline" disabled={busy || !address.trim()}>
                          Review
                        </Button>
                      </div>
                      <p className="text-xs text-muted-foreground">
                        {app.name} is self-hosted. The reviewed manifest is used with your deployment&apos;s
                        address, which can be on your local network: members&apos; browsers have to reach it,
                        this server doesn&apos;t.
                      </p>
                    </form>
                  </li>
                )}
              </Fragment>
            ))}
          </ul>
        </div>
      )}

      <form onSubmit={lookUp} className="grid gap-1.5">
        <Label htmlFor="manifest-url">Or a third-party manifest URL</Label>
        <div className="flex gap-2">
          <Input
            id="manifest-url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://raw.githubusercontent.com/you/your-app/main/print-vault-app.json"
            className="font-mono text-xs"
            required
          />
          <Button type="submit" variant="outline" disabled={busy || !url.trim()}>
            {busy && !review ? "Looking up…" : "Look up"}
          </Button>
        </div>
        <p className="text-xs text-muted-foreground">
          From wherever the app publishes it: GitHub, GitLab (also self-hosted), Gitea or Forgejo
          (a raw link, or the file&apos;s page), the app&apos;s own site, or any other host. It must
          pass the same checks as the included ones. You can also paste the app&apos;s own address,
          and Print Vault looks for <code>print-vault-app.json</code> there.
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
            onConfirm={(optional, name) => void install(optional, name)}
            onCancel={() => setReview(null)}
          />
        </div>
      )}
    </div>
  );
}
