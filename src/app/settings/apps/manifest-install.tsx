"use client";

// Installing an app from the manifest it publishes, and reviewing an update to one: what the admin is shown before anything is stored. The review is the point of the manifest: each permission in plain words, optional ones to decline, and on an update what would widen. See src/lib/apps/manifest.ts.

import { useState } from "react";
import { toast } from "sonner";
import { BadgeCheck, Check, ChevronRight, ExternalLink, ShieldAlert } from "lucide-react";
import { installAppFromManifest, previewAppManifest, type ManifestReview } from "./actions";
import { APP_PERMISSIONS, type AppPermission } from "@/lib/apps/permissions";
import type { VerifiedListing } from "@/lib/apps/verified/load";
import { AppIcon } from "@/components/app-icon";
import { cn } from "@/lib/utils";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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

export function MetaLink({ href, children }: { href: string; children: React.ReactNode }) {
  return (
    <a
      className="inline-flex items-center gap-1 underline underline-offset-2 hover:text-foreground"
      href={href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children}
      <ExternalLink className="size-3" />
    </a>
  );
}

// Verified or third-party, with the meaning in a tooltip for whoever wants it.
export function ProvenanceBadge({ manifest: m }: { manifest: ManifestReview["manifest"] }) {
  const appHost = new URL(m.origin).host;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        {m.verified ? (
          <Badge variant="secondary" tabIndex={0}>
            <BadgeCheck className="size-3.5" />
            Verified
          </Badge>
        ) : (
          <Badge className="bg-amber-500/15 text-amber-700 dark:text-amber-300" tabIndex={0}>
            <ShieldAlert className="size-3.5" />
            Third-party
          </Badge>
        )}
      </TooltipTrigger>
      <TooltipContent className="max-w-xs">
        {m.verified
          ? "On Print Vault's list of verified apps. Its manifest is read from the app's own repository."
          : m.publishedBySite
            ? `Not reviewed by anyone but you. The manifest comes from the app's own site, ${appHost}.`
            : `Not reviewed by anyone but you. The manifest is on ${new URL(m.manifestUrl).host}, not on the app's site, so anyone could have written it.`}
      </TooltipContent>
    </Tooltip>
  );
}

// The review before installing: who made it and where it runs, what it may do, and the name it gets here. The URLs are one click away for those who want them. Owns the name and the optional-permission choice; the parent remounts it (via `key`) for each new review.
export function InstallReview({
  review,
  busy,
  onConfirm,
  onCancel,
}: {
  review: ManifestReview;
  busy: boolean;
  onConfirm: (optional: AppPermission[], name: string) => void;
  onCancel: () => void;
}) {
  const m = review.manifest;
  const [optional, setOptional] = useState<AppPermission[]>([]);
  const [name, setName] = useState(review.suggestedName);
  const [showUrls, setShowUrls] = useState(false);
  const toggle = (p: AppPermission, on: boolean) =>
    setOptional((prev) => (on ? [...new Set([...prev, p])] : prev.filter((x) => x !== p)));

  return (
    <div className="grid gap-6">
      <header className="grid gap-3">
        <div className="flex items-center gap-3">
          <AppIcon name={m.name} icon={m.icon} className="size-12 rounded-xl text-lg" />
          <div className="grid min-w-0 gap-0.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-base font-semibold">{m.name}</span>
              <ProvenanceBadge manifest={m} />
            </div>
            <span className="text-sm text-muted-foreground">Runs on {new URL(m.origin).host}</span>
          </div>
        </div>
        {m.description && <p className="text-sm">{m.description}</p>}
        {(m.docs || m.source || m.license) && (
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-muted-foreground">
            {m.docs && <MetaLink href={m.docs}>Documentation</MetaLink>}
            {m.source && <MetaLink href={m.source}>Source code</MetaLink>}
            {m.license && <span>{m.license} licence</span>}
          </div>
        )}
      </header>

      {!m.verified && (
        <p className="flex gap-2 border-l-2 border-amber-500 pl-3 text-sm">
          Only install apps whose publisher you trust: it gets the files members open in it, and Print Vault
          can&apos;t see what it does with them.
        </p>
      )}

      <section className="grid gap-3">
        <h3 className="text-sm font-semibold">What it may do</h3>
        <ul className="grid gap-3">
          {m.required.map((p) => (
            <li key={p} className="flex items-start gap-2.5 text-sm">
              <Check className="mt-0.5 size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
              <span className="flex-1">{APP_PERMISSIONS[p].describe(m.extensions)}</span>
            </li>
          ))}
          {m.optional.map((p) => (
            <li key={p}>
              <label className="flex cursor-pointer items-start gap-2.5 text-sm">
                <input
                  type="checkbox"
                  checked={optional.includes(p)}
                  onChange={(e) => toggle(p, e.target.checked)}
                  className="mt-0.5 size-4 shrink-0 accent-primary"
                />
                <span className="flex-1">{APP_PERMISSIONS[p].describe(m.extensions)}</span>
                <Badge variant="outline" className="shrink-0">
                  Optional
                </Badge>
              </label>
            </li>
          ))}
          {m.unavailable.map((p) => (
            <li key={p} className="flex items-start gap-2.5 text-sm text-muted-foreground">
              <span className="size-4 shrink-0" />
              <span className="flex-1">{APP_PERMISSIONS[p].describe(m.extensions)}</span>
              <Badge variant="outline" className="shrink-0">
                Not offered here
              </Badge>
            </li>
          ))}
          {m.required.length === 0 && m.optional.length === 0 && (
            <li className="text-sm">Nothing beyond opening in a new tab: it gets no files and can&apos;t save.</li>
          )}
        </ul>
      </section>

      <div className="grid gap-1.5">
        <Label htmlFor={`name-${review.digest}`}>Name in this catalog</Label>
        <Input
          id={`name-${review.digest}`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={m.name}
          maxLength={60}
        />
      </div>

      <div className="grid gap-3">
        <button
          type="button"
          onClick={() => setShowUrls((v) => !v)}
          className="inline-flex w-fit items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
          aria-expanded={showUrls}
        >
          <ChevronRight className={cn("size-4 transition-transform", showUrls && "rotate-90")} />
          {showUrls ? "Hide the URLs it uses" : "Show the URLs it uses"}
        </button>
        {showUrls && <AppUrls manifest={m} location={review.location} />}
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="outline" disabled={busy} onClick={onCancel}>
          Cancel
        </Button>
        <Button disabled={busy} onClick={() => onConfirm(optional, name)}>
          Install
        </Button>
      </div>
    </div>
  );
}

function AppUrls({ manifest: m, location }: { manifest: ManifestReview["manifest"]; location: string }) {
  const rows: [string, string][] = [
    ["Manifest", location],
    ...(m.startUrlTemplate ? [["Start URL", m.startUrlTemplate] as [string, string]] : []),
    ...(m.urlTemplate ? [["Open-a-file URL", m.urlTemplate] as [string, string]] : []),
  ];
  return (
    <dl className="grid gap-2 text-sm">
      {rows.map(([label, value]) => (
        <div key={label} className="grid gap-1">
          <dt className="text-muted-foreground">{label}</dt>
          <dd>
            <code className="block break-all rounded-md bg-muted px-2 py-1.5 text-xs">{value}</code>
          </dd>
        </div>
      ))}
    </dl>
  );
}

// A verified app in the Verified tab (src/lib/apps/verified/), and whether it's installed here. A self-hosted one asks where it runs.
export type VerifiedItem = VerifiedListing & { installed: boolean };

// Review, then install: shared by the verified apps and the manifest URL. `onInstalled` gets the new app's id.
function useInstall(onInstalled: (id: string) => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<ManifestReview | null>(null);

  async function load(address: string) {
    setBusy(true);
    setError(null);
    setReview(null);
    const res = await previewAppManifest(address).catch(() => ({ error: "Looking up the manifest failed" }));
    setBusy(false);
    if ("error" in res) setError(res.error);
    else setReview(res);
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
    if (res.error || !res.id) return void toast.error(res.error ?? "Installing failed");
    toast.success(`${name.trim() || review.manifest.name} installed`);
    onInstalled(res.id);
  }

  const reviewCard = review && (
    <div className="rounded-lg border p-4">
      <InstallReview
        key={review.digest}
        review={review}
        busy={busy}
        onConfirm={(optional, name) => void install(optional, name)}
        onCancel={() => setReview(null)}
      />
    </div>
  );
  return { busy, error, review, load, reviewCard };
}

export function VerifiedApps({ apps, onInstalled }: { apps: VerifiedItem[]; onInstalled: (id: string) => void }) {
  const flow = useInstall(onInstalled);
  // The self-hosted app whose address is being asked for, and the address typed so far.
  const [addressFor, setAddressFor] = useState<string | null>(null);
  const [address, setAddress] = useState("");

  if (flow.review) return flow.reviewCard;
  return (
    <div className="grid gap-3">
      <p className="text-sm">Apps Print Vault&apos;s maintainers vouch for. Each manifest comes from the app&apos;s own repository.</p>
      <ul className="grid gap-2">
        {apps.map((app) => (
          <li key={app.ref} className="grid gap-3 rounded-lg border p-3">
            <div className="flex items-center gap-3">
              <AppIcon name={app.name} icon={app.icon} className="size-10 rounded-lg" />
              <div className="min-w-0 flex-1">
                <p className="font-medium">{app.name}</p>
                {app.description && <p className="text-sm text-muted-foreground line-clamp-2">{app.description}</p>}
                {app.unavailable && (
                  <p className="text-sm text-muted-foreground">Its manifest can&apos;t be read right now.</p>
                )}
                {app.selfHosted && app.help && (
                  <a
                    href={app.help}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="mt-1 inline-flex items-center gap-1 text-sm underline underline-offset-2"
                  >
                    How to deploy it
                    <ExternalLink className="size-3.5" />
                  </a>
                )}
              </div>
              {app.installed ? (
                <Badge variant="outline">Installed</Badge>
              ) : (
                <Button
                  size="sm"
                  disabled={flow.busy}
                  onClick={() => (app.selfHosted ? setAddressFor(app.ref) : void flow.load(app.ref))}
                >
                  Install
                </Button>
              )}
            </div>
            {addressFor === app.ref && (
              <form
                className="grid gap-1.5"
                onSubmit={(e) => {
                  e.preventDefault();
                  void flow.load(`${app.ref}@${address.trim()}`);
                }}
              >
                <Label htmlFor={`address-${app.ref.replace(/[^a-z0-9]+/gi, "-")}`}>Where do you run {app.name}?</Label>
                <div className="flex gap-2">
                  <Input
                    id={`address-${app.ref.replace(/[^a-z0-9]+/gi, "-")}`}
                    value={address}
                    onChange={(e) => setAddress(e.target.value)}
                    placeholder="https://scad.example.com/ or http://192.168.1.20:8080/"
                    className="font-mono text-xs"
                    autoFocus
                    required
                  />
                  <Button type="submit" disabled={flow.busy || !address.trim()}>
                    {flow.busy ? "Looking up…" : "Review"}
                  </Button>
                </div>
                <p className="text-sm text-muted-foreground">
                  Deploy it first; installing only connects it. A local-network address is fine.
                </p>
              </form>
            )}
          </li>
        ))}
      </ul>
      {flow.error && <p className="text-sm text-destructive">{flow.error}</p>}
    </div>
  );
}

export function ManifestUrlInstall({ onInstalled }: { onInstalled: (id: string) => void }) {
  const flow = useInstall(onInstalled);
  const [url, setUrl] = useState("");

  if (flow.review) return flow.reviewCard;
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void flow.load(url);
      }}
      className="grid gap-3"
    >
      <div className="grid gap-1.5">
        <Label htmlFor="manifest-url">Manifest URL</Label>
        <div className="flex gap-2">
          <Input
            id="manifest-url"
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder="https://raw.githubusercontent.com/you/your-app/main/print-vault-app.json"
            className="font-mono text-xs"
            autoFocus
            required
          />
          <Button type="submit" disabled={flow.busy || !url.trim()}>
            {flow.busy ? "Looking up…" : "Look up"}
          </Button>
        </div>
      </div>
      <p className="text-sm text-muted-foreground">
        A raw link or file page from GitHub, GitLab, Gitea or any other host, or the app&apos;s own address.
      </p>
      {flow.error && <p className="text-sm text-destructive">{flow.error}</p>}
    </form>
  );
}
