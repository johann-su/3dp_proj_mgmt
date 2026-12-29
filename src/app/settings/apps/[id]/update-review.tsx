"use client";

// The update review: the one job is deciding whether to apply this manifest, so the changes are the content. Changes that widen access come first, behind an amber rule; the rest is a plain list of what changes from what to what. Settings that aren't part of an update (the name, which optional permissions to hold) live in the Edit dialog instead.

import { useState } from "react";
import { ArrowRight } from "lucide-react";
import type { ManifestReview } from "../actions";
import { MetaLink, ProvenanceBadge } from "../manifest-install";
import type { ManifestChange } from "@/lib/apps/manifest";
import { APP_PERMISSIONS, type AppPermission } from "@/lib/apps/permissions";
import { AppIcon } from "@/components/app-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";

type FieldChange = Extract<ManifestChange, { kind: "field" }>;

const FIELD_LABEL: Record<FieldChange["field"], string> = {
  site: "Site",
  version: "Version",
  icon: "Icon",
  name: "Name",
  description: "Description",
  docs: "Documentation",
  deploy: "Deploy guide",
  license: "Licence",
  source: "Source code",
  homepage: "Homepage",
  startUrl: "Start URL",
  openUrl: "Open-a-file URL",
};

const LINK_FIELDS = new Set<FieldChange["field"]>(["docs", "deploy", "source", "homepage"]);
const URL_FIELDS = new Set<FieldChange["field"]>(["startUrl", "openUrl"]);

// A link shown as where it points (host and path), not as a bare "link".
function linkText(href: string): string {
  const url = new URL(href);
  return `${url.host}${url.pathname === "/" ? "" : url.pathname}${url.hash}`;
}

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid gap-1 sm:grid-cols-[8.5rem_minmax(0,1fr)] sm:gap-4">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="min-w-0 text-sm">{children}</dd>
    </div>
  );
}

function FieldValue({ change, appName }: { change: FieldChange; appName: string }) {
  const { field, before, after } = change;
  if (field === "icon") {
    return (
      <span className="flex items-center gap-3">
        <AppIcon name={appName} icon={before} className="size-9 rounded-lg" />
        <ArrowRight className="size-4 text-muted-foreground" />
        <AppIcon name={appName} icon={after} className="size-9 rounded-lg" />
      </span>
    );
  }
  if (after === null) return <span className="text-muted-foreground">Removed</span>;
  if (LINK_FIELDS.has(field)) {
    return (
      <span className="flex min-w-0 items-center gap-2">
        <span className="min-w-0 truncate" title={after}>
          <MetaLink href={after}>{linkText(after)}</MetaLink>
        </span>
        {before === null && <Badge variant="secondary">New</Badge>}
      </span>
    );
  }
  if (URL_FIELDS.has(field)) {
    return (
      <span className="grid gap-1">
        <span className="flex items-start gap-2">
          <code className="min-w-0 flex-1 break-all rounded-md bg-muted px-2 py-1 text-xs">{after}</code>
          {before === null && <Badge variant="secondary">New</Badge>}
        </span>
        {before && <span className="break-all text-xs text-muted-foreground line-through">{before}</span>}
      </span>
    );
  }
  if (field === "description") return <span className="line-clamp-3">{after}</span>;
  return before === null ? (
    <span className="flex items-center gap-2">
      {after}
      <Badge variant="secondary">New</Badge>
    </span>
  ) : (
    <span className="flex flex-wrap items-center gap-2">
      <span className="text-muted-foreground line-through">{before}</span>
      <ArrowRight className="size-3.5 text-muted-foreground" />
      <span>{after}</span>
    </span>
  );
}

export function UpdateReview({
  review,
  appName,
  busy,
  onConfirm,
  onCancel,
}: {
  review: ManifestReview;
  appName: string;
  busy: boolean;
  // The optional permissions to hold afterwards: the approved ones still offered, plus newly offered ones ticked here.
  onConfirm: (optional: AppPermission[]) => void;
  onCancel: () => void;
}) {
  const m = review.manifest;
  const changes = review.changes ?? null;
  const [optional, setOptional] = useState<AppPermission[]>(review.approvedOptional ?? []);
  const toggle = (p: AppPermission, on: boolean) =>
    setOptional((prev) => (on ? [...new Set([...prev, p])] : prev.filter((x) => x !== p)));

  const widening = changes?.filter((c) => c.widens) ?? [];
  // A new version number is the dialog's description ("From version 0.1.0 to 0.2.0."), so it isn't repeated as a row. Only a dropped one is.
  const rest = changes?.filter((c) => !c.widens && !(c.kind === "field" && c.field === "version" && c.after !== null)) ?? [];
  const accessChanges = changes?.some((c) => c.kind === "permission" || c.kind === "types" || (c.kind === "field" && c.field === "site"));
  const holds = [...m.required, ...optional.filter((p) => m.optional.includes(p))];
  const nothing = changes !== null && changes.length === 0;

  return (
    <div className="grid gap-6">
      <header className="flex items-center gap-3">
        <AppIcon name={appName} icon={m.icon} className="size-11 rounded-xl text-lg" />
        <div className="grid min-w-0 gap-0.5">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-base font-semibold">{appName}</span>
            <ProvenanceBadge manifest={m} />
          </div>
          <span className="text-sm text-muted-foreground">Runs on {new URL(m.origin).host}</span>
        </div>
      </header>

      {changes === null && (
        <p className="text-sm">
          The approved copy of its manifest can&apos;t be read, so the changes can&apos;t be listed. Updating replaces it
          with the one shown under the app&apos;s technical details.
        </p>
      )}
      {nothing && <p className="text-sm">Nothing changed since you approved it.</p>}

      {widening.length > 0 && (
        // The rule sits in the margin, so these rows line up with the ones below.
        <section className="-ml-4 grid gap-3 border-l-2 border-amber-500 pl-3.5">
          <h3 className="text-sm font-semibold">Needs your approval</h3>
          <dl className="grid gap-3">
            {widening.map((c, i) =>
              c.kind === "permission" ? (
                c.change === "offered" ? (
                  <Row key={i} label="Asks for">
                    <label className="flex cursor-pointer items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={optional.includes(c.permission)}
                        onChange={(e) => toggle(c.permission, e.target.checked)}
                        className="mt-0.5 size-4 shrink-0 accent-primary"
                      />
                      <span className="flex-1">{APP_PERMISSIONS[c.permission].describe(m.extensions)}</span>
                      <Badge variant="outline" className="shrink-0">
                        Optional
                      </Badge>
                    </label>
                  </Row>
                ) : (
                  <Row key={i} label="Now requires">
                    {APP_PERMISSIONS[c.permission].describe(m.extensions)}
                  </Row>
                )
              ) : c.kind === "types" ? (
                <Row key={i} label="Also opens">
                  <span className="flex flex-wrap gap-1">
                    {c.added.map((ext) => (
                      <Badge key={ext} variant="secondary" className="font-mono text-[11px]">
                        {ext}
                      </Badge>
                    ))}
                  </span>
                </Row>
              ) : (
                <Row key={i} label="Moves to">
                  <span className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground line-through">{c.before && new URL(c.before).host}</span>
                    <ArrowRight className="size-3.5 text-muted-foreground" />
                    <span className="font-medium">{c.after && new URL(c.after).host}</span>
                  </span>
                </Row>
              ),
            )}
          </dl>
        </section>
      )}

      {rest.length > 0 && (
        <section className="grid gap-3">
          <h3 className="text-sm font-semibold">{widening.length > 0 ? "Also changes" : "What changes"}</h3>
          <dl className="grid gap-3">
            {rest.map((c, i) =>
              c.kind === "permission" ? (
                <Row key={i} label="No longer uses">
                  {APP_PERMISSIONS[c.permission].label}
                </Row>
              ) : c.kind === "types" ? (
                <Row key={i} label="No longer opens">
                  <span className="flex flex-wrap gap-1">
                    {c.removed.map((ext) => (
                      <Badge key={ext} variant="outline" className="font-mono text-[11px] line-through">
                        {ext}
                      </Badge>
                    ))}
                  </span>
                </Row>
              ) : (
                <Row key={i} label={FIELD_LABEL[c.field]}>
                  <FieldValue change={c} appName={appName} />
                </Row>
              ),
            )}
          </dl>
        </section>
      )}

      {changes !== null && !accessChanges && holds.length > 0 && (
        <p className="text-sm text-muted-foreground">
          What it may do stays the same: {holds.map((p) => APP_PERMISSIONS[p].label.toLowerCase()).join(", ")}.
        </p>
      )}

      <div className="flex justify-end gap-2">
        {nothing && review.unchanged ? (
          <Button variant="outline" onClick={onCancel}>
            Close
          </Button>
        ) : (
          <>
            <Button variant="outline" disabled={busy} onClick={onCancel}>
              Cancel
            </Button>
            <Button disabled={busy} onClick={() => onConfirm(optional)}>
              {widening.length > 0 ? "Approve and update" : "Update"}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}
