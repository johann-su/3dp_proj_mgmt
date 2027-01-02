"use client";

import { useState } from "react";
import Link from "next/link";
import type { AppNetwork } from "@/lib/apps/reachability";
import type { AppCardData } from "./app-card-data";
import { AppNetworkNote } from "./app-network";
import { OpenAppButton } from "./open-app-button";
import { AppIcon } from "@/components/app-icon";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

export type DirectoryApp = AppCardData & {
  // Live models it saved to (created or edited), shown as a way to its page (./[id]), where they reopen in it.
  modelCount: number;
  // Whether its address is on a local network, streamed in after the page (see ./app-network.tsx). Null when it has no URL to check.
  network: Promise<AppNetwork | null> | null;
};

// One app's card: what it is and how to open it. What it may do and how files reach it are on its page. The card owns the "opened" hint, which tells the member where the result goes once the app's tab is open.
function AppCard({ app }: { app: DirectoryApp }) {
  const [opened, setOpened] = useState(false);

  return (
    <Card>
      <CardContent className="flex h-full flex-col gap-3 py-5">
        <div className="flex items-start gap-3">
          {/* The icon the server fetched at install (a data URL, see src/lib/apps/icon.ts), or a letter tile. Never loaded from the app's site, which would tell it who browses this catalog. */}
          <AppIcon name={app.name} icon={app.icon} className="size-10 rounded-lg text-base" />
          <div className="min-w-0 grid gap-1">
            <Link href={`/apps/${app.id}`} prefetch={false} className="truncate font-medium hover:underline">
              {app.name}
            </Link>
            <AppNetworkNote network={app.network} name={app.name} />
            <div className="flex flex-wrap gap-1">
              {app.opensFiles &&
                app.extensions.map((ext) => (
                  <Badge key={ext} variant="outline" className="font-mono text-[11px]">
                    {ext}
                  </Badge>
                ))}
            </div>
          </div>
        </div>

        {app.description && <p className="text-sm text-muted-foreground">{app.description}</p>}

        <div className="mt-auto grid gap-2">
          {opened && (
            <p className="text-sm">
              {app.startSavesBack ? (
                <>
                  Your first save in {app.name} creates a new model, and later saves add versions to it. It shows up
                  under <Link className="underline" href={`/apps/${app.id}`}>{app.name}</Link> and in{" "}
                  <Link className="underline" href="/models/mine">My Models</Link>.
                </>
              ) : (
                <>
                  Done in {app.name}? Add what you exported with{" "}
                  <Link className="underline" href="/models/new">New model</Link>.
                </>
              )}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <OpenAppButton app={app} onOpened={() => setOpened(true)} />
            {app.modelCount > 0 && (
              <Button asChild size="sm" variant="ghost">
                <Link href={`/apps/${app.id}`} prefetch={false}>
                  {app.modelCount} {app.modelCount === 1 ? "model" : "models"} saved from it
                </Link>
              </Button>
            )}
          </div>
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
              Add the first one under Settings → Apps. ScadDesigner is ready to install there.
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
  apps: DirectoryApp[];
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
