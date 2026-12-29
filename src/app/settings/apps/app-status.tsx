"use client";

// Settings → Apps: whether an app answers the server, and where its address is. Both come from src/lib/apps/reachability.ts as promises the pages don't wait for, so a dead app holds up only its own line. Answering the server is the admin's signal that a deployment broke. It isn't what members see: the server usually sits inside the network a self-hosted app runs on, so members get the "Local network" note on the Apps page instead.

import { Suspense, use } from "react";
import type { AppNetwork, Reachability } from "@/lib/apps/reachability";
import { cn } from "@/lib/utils";

function Dot({ className }: { className: string }) {
  return <span className={cn("mt-[0.45em] size-1.5 shrink-0 rounded-full", className)} />;
}

// A tile says nothing while the app answers: the overview stays quiet unless something is wrong.
function TileResolved({ status }: { status: Promise<Reachability> }) {
  const r = use(status);
  if (r.online) return null;
  return <span className="text-xs font-medium text-red-600 dark:text-red-400">Offline</span>;
}

export function TileStatus({ status }: { status: Promise<Reachability> | null }) {
  if (!status) return null;
  return (
    <Suspense fallback={null}>
      <TileResolved status={status} />
    </Suspense>
  );
}

function StatusResolved({ status }: { status: Promise<Reachability> }) {
  const r = use(status);
  return (
    <span className="flex gap-1.5">
      <Dot className={r.online ? "bg-emerald-500" : "bg-red-500"} />
      {r.online ? "Online" : `Offline: ${r.reason}`}
    </span>
  );
}

// "Online", or why not, as the server sees it right now (the app's page checks fresh on every view).
export function StatusValue({ status }: { status: Promise<Reachability> | null }) {
  if (!status) return <span className="text-muted-foreground">No URL to check</span>;
  return (
    <Suspense
      fallback={
        <span className="flex gap-1.5 text-muted-foreground">
          <Dot className="animate-pulse bg-muted-foreground/40" />
          Checking…
        </span>
      }
    >
      <StatusResolved status={status} />
    </Suspense>
  );
}

function NetworkResolved({ network }: { network: Promise<AppNetwork | null> }) {
  const n = use(network);
  if (!n) return <span className="text-muted-foreground">Doesn&apos;t resolve from this server</span>;
  return (
    <span className="grid gap-0.5">
      <span className="font-mono text-xs">{n.addresses.join(", ")}</span>
      <span className="text-xs text-muted-foreground">
        {n.local ? "Local network: members away from it need a VPN" : "Public address"}
      </span>
    </span>
  );
}

// The addresses the app's host resolves to, and whether that keeps members outside the network from opening it (the Apps page tells them so).
export function NetworkValue({ network }: { network: Promise<AppNetwork | null> | null }) {
  if (!network) return <span className="text-muted-foreground">No URL to check</span>;
  return (
    <Suspense fallback={<span className="text-muted-foreground">Looking up…</span>}>
      <NetworkResolved network={network} />
    </Suspense>
  );
}
