"use client";

import { useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ExternalLink } from "lucide-react";
import { appStartUrl } from "./actions";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import type { AppPermission } from "@/lib/apps/permissions";

export type AppCardData = {
  id: string;
  name: string;
  description: string;
  // A start URL that hands out nothing, opened as a plain link.
  startHref: string | null;
  // A start URL with {returnUrl}: its link is minted on click.
  startSavesBack: boolean;
  // Whether it is offered in model files' menus, and for which types.
  opensFiles: boolean;
  extensions: string[];
  // What an admin approved it to do, said on the card so members know before clicking.
  permissions: AppPermission[];
};

// One app's card. It owns the "opened" hint, which tells the member where the result goes once the app's tab is open.
function AppCard({ app }: { app: AppCardData }) {
  const [opened, setOpened] = useState(false);
  const canStart = app.startSavesBack || app.startHref !== null;

  async function start() {
    // Open the tab synchronously, inside the click, so the popup blocker allows it, then point it at the app once the server has minted the save-back link. Cutting the opener keeps the third-party page from scripting this one.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    const res = await appStartUrl(app.id).catch(() => null);
    if (!res || "error" in res) {
      tab?.close();
      toast.error(res?.error ?? `Couldn't open ${app.name}`);
      return;
    }
    if (tab) tab.location.href = res.url;
    else window.location.assign(res.url);
    setOpened(true);
  }

  return (
    <Card>
      <CardContent className="flex h-full flex-col gap-3 py-5">
        <div className="flex items-start gap-3">
          {/* A letter tile, not the app's favicon: the CSP allows same-origin images only, and fetching a third party's icon would tell it who browses this catalog. */}
          <div
            aria-hidden
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-base font-semibold"
          >
            {app.name.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 grid gap-1">
            <span className="truncate font-medium">{app.name}</span>
            <div className="flex flex-wrap gap-1">
              {app.opensFiles && app.extensions.map((ext) => (
                <Badge key={ext} variant="outline" className="font-mono text-[11px]">
                  {ext}
                </Badge>
              ))}
            </div>
          </div>
        </div>

        {app.description && <p className="text-sm text-muted-foreground">{app.description}</p>}
        {(app.permissions.includes("create-models") || app.permissions.includes("save-versions")) && (
          <ul className="grid gap-0.5 text-xs text-muted-foreground">
            {app.permissions.includes("create-models") && <li>Can create models in your name</li>}
            {app.permissions.includes("save-versions") && (
              <li>Can save new versions of the models you open it from</li>
            )}
          </ul>
        )}

        <div className="mt-auto grid gap-2 text-xs text-muted-foreground">
          {app.opensFiles && (
            <p>
              To work on a file you already have, open the model and choose {app.name} from the
              file&apos;s download menu.
            </p>
          )}
          {opened &&
            (app.startSavesBack ? (
              <p>
                Your first save in {app.name} creates a new model, and later saves add versions to
                it. Find it under <Link className="underline" href="/models/mine">My Models</Link>.
              </p>
            ) : (
              <p>
                Done in {app.name}? Add what you exported with{" "}
                <Link className="underline" href="/models/new">New model</Link>.
              </p>
            ))}
          {canStart && (
            <div>
              {app.startHref ? (
                <Button asChild size="sm">
                  <a
                    href={app.startHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setOpened(true)}
                  >
                    <ExternalLink className="size-4" />
                    Open
                  </a>
                </Button>
              ) : (
                <Button size="sm" onClick={() => void start()}>
                  <ExternalLink className="size-4" />
                  Open
                </Button>
              )}
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  );
}

// Who is looking at an empty page decides the hint: an admin can add an app right away, a member has to ask one, and on an instance with no admin yet the operator has to make one first.
export type AppsViewer = "admin" | "member" | "no-admin";

function EmptyState({ viewer, viewerEmail }: { viewer: AppsViewer; viewerEmail: string }) {
  return (
    <Card className="border-dashed">
      <CardContent className="grid gap-3 py-8 text-sm">
        <p className="font-medium">No apps yet</p>
        <p className="text-muted-foreground">
          Apps are web tools that work with your catalog: an OpenSCAD editor whose saves become
          models, a scan measurer you can open a file in, a terrain-map generator. Once one is
          added it appears here, and apps that take a file also show up in that file&apos;s download
          menu.
        </p>
        {viewer === "admin" ? (
          <>
            <p className="text-muted-foreground">
              Add the first one under Settings → Apps. ScanRuler and TrailPrint3D are ready-made
              presets.
            </p>
            <div>
              <Button asChild size="sm">
                <Link href="/settings/apps">Add an app</Link>
              </Button>
            </div>
          </>
        ) : viewer === "member" ? (
          <p className="text-muted-foreground">
            Only admins can add apps. Ask one to add it under Settings → Apps.
          </p>
        ) : (
          <p className="text-muted-foreground">
            Only admins can add apps, and this instance has no admin yet. Whoever runs it can make
            you one: set <code className="text-foreground">INITIAL_ADMIN_EMAIL={viewerEmail}</code>{" "}
            in the environment, restart, and open Settings. Settings → Apps then appears there.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function AppsDirectory({
  apps,
  viewer,
  viewerEmail,
}: {
  apps: AppCardData[];
  viewer: AppsViewer;
  viewerEmail: string;
}) {
  if (apps.length === 0) return <EmptyState viewer={viewer} viewerEmail={viewerEmail} />;
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      {apps.map((app) => (
        <AppCard key={app.id} app={app} />
      ))}
    </div>
  );
}
