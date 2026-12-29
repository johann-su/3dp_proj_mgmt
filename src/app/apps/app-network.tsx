"use client";

// The "Local network" line on the Apps pages, for an app whose address is private (src/lib/apps/reachability.ts): a member away from that network knows to connect a VPN before opening it. Apps on public addresses show nothing. The page passes the server's DNS answer as a promise without waiting, so the line streams in.

import { Suspense, use } from "react";
import { House } from "lucide-react";
import type { AppNetwork } from "@/lib/apps/reachability";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

function Resolved({ network, name }: { network: Promise<AppNetwork | null>; name: string }) {
  const n = use(network);
  if (!n?.local) return null;
  return (
    <Tooltip>
      {/* Focusable, so the explanation is reachable from the keyboard too. */}
      <TooltipTrigger asChild>
        <span
          tabIndex={0}
          className="flex w-fit items-center gap-1.5 rounded-sm text-xs text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <House className="size-3.5 shrink-0" />
          Local network
        </span>
      </TooltipTrigger>
      <TooltipContent className="max-w-64">
        {name} runs on a local network. You can open it from that network; from anywhere else, connect to it over a VPN first.
      </TooltipContent>
    </Tooltip>
  );
}

export function AppNetworkNote({ network, name }: { network: Promise<AppNetwork | null> | null; name: string }) {
  if (!network) return null;
  return (
    <Suspense fallback={null}>
      <Resolved network={network} name={name} />
    </Suspense>
  );
}
