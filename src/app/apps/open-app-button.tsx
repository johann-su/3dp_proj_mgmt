"use client";

// Opening an app from this catalog. The link is minted on click (its tokens are short-lived, so it can't be built at render). The tab is opened synchronously inside the click, so the popup blocker allows it, and pointed at the app once the server answers. Cutting the opener keeps the third-party page from scripting this one.

import { toast } from "sonner";
import { ExternalLink } from "lucide-react";
import { appStartUrl } from "./actions";
import type { AppCardData } from "./app-card-data";
import { Button } from "@/components/ui/button";

export async function openMinted(mint: () => Promise<{ url: string } | { error: string }>, failure: string) {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  const res = await mint().catch(() => null);
  if (!res || "error" in res) {
    tab?.close();
    toast.error(res?.error ?? failure);
    return false;
  }
  if (tab) tab.location.href = res.url;
  else window.location.assign(res.url);
  return true;
}

// The app's start: a plain link when it hands out nothing, a minted save-back link otherwise. Renders nothing for an app that only opens files.
export function OpenAppButton({ app, onOpened }: { app: AppCardData; onOpened?: () => void }) {
  if (app.startHref) {
    return (
      <Button asChild size="sm">
        <a href={app.startHref} target="_blank" rel="noopener noreferrer" onClick={onOpened}>
          <ExternalLink className="size-4" />
          Open
        </a>
      </Button>
    );
  }
  if (!app.startSavesBack) return null;
  return (
    <Button
      size="sm"
      onClick={async () => {
        if (await openMinted(() => appStartUrl(app.id), `Couldn't open ${app.name}`)) onOpened?.();
      }}
    >
      <ExternalLink className="size-4" />
      Open
    </Button>
  );
}
