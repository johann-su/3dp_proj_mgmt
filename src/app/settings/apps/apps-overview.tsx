"use client";

// Settings → Apps: the installed apps as tiles, each opening its own page, and an Add app button. Deliberately quiet: the details live on each app's page.

import Link from "next/link";
import { Blocks } from "lucide-react";
import { AppIcon } from "@/components/app-icon";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import type { Reachability } from "@/lib/apps/reachability";
import { AddAppDialog } from "./add-app-dialog";
import { TileStatus } from "./app-status";
import type { VerifiedItem } from "./manifest-install";

export type AppTile = {
  id: string;
  name: string;
  icon: string | null;
  enabled: boolean;
  kind: "verified" | "third-party" | "manual";
  host: string;
  // A verified app whose repository has a newer manifest than the approved copy.
  updateAvailable: boolean;
  // Whether it answers the server, streamed in (see ./app-status.tsx). The tile mentions it only when it doesn't.
  reachability: Promise<Reachability> | null;
};

const KIND_LABEL: Record<AppTile["kind"], string> = {
  verified: "Verified",
  "third-party": "Third-party",
  manual: "Added manually",
};

function Tile({ app }: { app: AppTile }) {
  return (
    <Link
      href={`/settings/apps/${app.id}`}
      className="group overflow-hidden rounded-xl border bg-card transition-colors hover:border-foreground/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <div className="flex h-32 items-center justify-center bg-muted/50">
        <AppIcon
          name={app.name}
          icon={app.icon}
          className={cn("size-16 rounded-2xl text-2xl transition-transform group-hover:scale-105", !app.enabled && "opacity-40 grayscale")}
        />
      </div>
      <div className="grid gap-0.5 px-4 py-3">
        <span className="truncate font-medium">{app.name}</span>
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span className={cn("size-1.5 rounded-full", app.enabled ? "bg-emerald-500" : "bg-muted-foreground/40")} />
          {app.enabled ? "Enabled" : "Disabled"} · {KIND_LABEL[app.kind]}
        </span>
        {app.updateAvailable && <span className="text-xs font-medium text-primary">Update available</span>}
        <TileStatus status={app.reachability} />
      </div>
    </Link>
  );
}

export function AppsOverview({ apps, verified }: { apps: AppTile[]; verified: VerifiedItem[] }) {
  return (
    <div className="grid gap-6">
      <div className="flex items-start justify-between gap-4">
        <div className="grid gap-1">
          <h1 className="text-lg font-semibold">Apps</h1>
          <p className="text-sm">Web tools members start from the Apps page or open model files in.</p>
        </div>
        <AddAppDialog verified={verified} />
      </div>

      {apps.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center gap-3 py-12 text-center">
            <Blocks className="size-8 text-muted-foreground" />
            <div className="grid gap-1">
              <p className="font-medium">No apps yet</p>
              <p className="max-w-sm text-sm">
                ScadDesigner is a verified app, ready to install. Any other app installs from the manifest it
                publishes.
              </p>
            </div>
            <AddAppDialog verified={verified} />
          </CardContent>
        </Card>
      ) : (
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-3">
          {apps.map((app) => (
            <Tile key={app.id} app={app} />
          ))}
        </div>
      )}
    </div>
  );
}
