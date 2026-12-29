"use client";

// Slicer deep links (orcaslicer:// / bambustudioopen://) need an absolute URL to the .3mf file, which is only known in the browser — hence a client component. The same menu offers the registered apps (Settings → Apps) that open this file type.

import { AppWindow, Download, ExternalLink } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import type { AppLaunchOption } from "@/lib/apps/template";
import { appLaunchUrl } from "../app-actions";

// Orca and Bambu register different URL schemes (`orcaslicer:` vs. `bambustudioopen:` — NOT `bambustudio:`, an unregistered scheme fails silently) AND parse the link differently, so each builds its own URL from the same tokened file URL (`.../api/files/<id>/<token>/<name>.3mf`) and the `.3mf` name. Both apps download the URL themselves, without the session cookie, so the URL carries a signed access token — as a PATH segment, not `?token=`, because Orca keeps the query string when naming the file (below):
//
// - Orca matches `orcaslicer://open?file=<url>`, treats the entire remainder as the URL to fetch, and names the saved file from that URL's LAST PATH SEGMENT without stripping any query string (`filename_from_url` in Downloader.cpp) — the trailing `<name>.3mf` segment yields a real `.3mf` name instead of the bare UUID (this matches the link Printables/MakerWorld generate). A `&name=` param would just corrupt the fetched URL (our route 404s on the bad id), so it must not be used here. (`open?file=`, no slash: Orca's regex accepts a `open/?` slash too, but that's the legacy PrusaSlicer "mysterious slash".)
// - Bambu's macOS handler takes whatever follows `bambustudioopen://`, decodes it once, and treats it as the raw download URL (rejected unless it starts with http/https — an `open/?file=` prefix breaks it). It then splits a trailing `&name=` off to name the file, refusing it unless the name ends in `.3mf` (the bare-UUID URL has no extension). Matching MakerWorld's own links, the whole `<url>&name=<file>.3mf` is percent-encoded as one blob so the browser can't mangle the literal `&`/`:` before the OS gets it.
const SLICERS = [
  {
    name: "Orca Slicer",
    buildUrl: (fileUrl: string) =>
      `orcaslicer://open?file=${encodeURIComponent(fileUrl)}`,
  },
  {
    name: "Bambu Studio",
    buildUrl: (fileUrl: string, name: string) =>
      `bambustudioopen://${encodeURIComponent(`${fileUrl}&name=${name}`)}`,
  },
] as const;

export function FileDownloadMenu({
  slicerPath,
  downloadHref,
  filename,
  makerworldUrl,
  fileId,
  apps,
}: {
  // Cookie-less file URL prefix with the credential as a path segment — `/api/files/<id>/<file token>` for members, or `/api/files/shared/<id>/<share token>` on public share pages. Minted server-side; it, not a cookie, authenticates the slicer's download. Null hides the slicer entries (only .3mf files open in a slicer).
  slicerPath: string | null;
  downloadHref: string;
  filename: string;
  makerworldUrl?: string;
  // The live file, for the app links (null in previews and on share pages).
  fileId: string | null;
  // Registered apps that open this file type.
  apps: AppLaunchOption[];
}) {
  function openInSlicer(
    path: string,
    buildUrl: (fileUrl: string, name: string) => string,
  ) {
    const name = /\.3mf$/i.test(filename) ? filename : `${filename}.3mf`;
    const fileUrl = `${window.location.origin}${path}/${encodeURIComponent(name)}`;
    window.location.assign(buildUrl(fileUrl, name));
  }

  async function openInApp(app: AppLaunchOption, id: string) {
    // Open the tab synchronously, inside the click, so the popup blocker allows it, and point it at the app once the server has minted the link (its tokens are short-lived, so it can't be built at render). Cutting the opener keeps the third-party page from scripting this one.
    const tab = window.open("", "_blank");
    if (tab) tab.opener = null;
    const res = await appLaunchUrl(app.id, id).catch(() => null);
    if (!res || "error" in res) {
      tab?.close();
      toast.error(res?.error ?? `Couldn't open ${filename} in ${app.name}`);
      return;
    }
    if (tab) tab.location.href = res.url;
    else window.location.assign(res.url);
  }

  return (
    <DropdownMenu>
      <Tooltip>
        <TooltipTrigger asChild>
          <DropdownMenuTrigger asChild>
            <Button
              size="icon"
              variant="outline"
              className="shrink-0"
              aria-label={`Download or open ${filename}`}
            >
              <Download className="size-4" />
            </Button>
          </DropdownMenuTrigger>
        </TooltipTrigger>
        <TooltipContent>Download or open</TooltipContent>
      </Tooltip>
      <DropdownMenuContent align="end" className="min-w-40">
        <DropdownMenuItem asChild>
          <a href={downloadHref}>
            <Download className="size-4" />
            Download
          </a>
        </DropdownMenuItem>
        {(slicerPath || (fileId && apps.length > 0)) && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel>Open in</DropdownMenuLabel>
          </>
        )}
        {slicerPath &&
          SLICERS.map((slicer) => (
            <DropdownMenuItem
              key={slicer.name}
              onSelect={() => openInSlicer(slicerPath, slicer.buildUrl)}
            >
              {slicer.name}
            </DropdownMenuItem>
          ))}
        {fileId &&
          apps.map((app) => (
            <DropdownMenuItem key={app.id} onSelect={() => void openInApp(app, fileId)}>
              <AppWindow className="size-4" />
              {app.name}
            </DropdownMenuItem>
          ))}
        {makerworldUrl && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem asChild>
              <a href={makerworldUrl} target="_blank" rel="noopener noreferrer">
                <ExternalLink className="size-4" />
                MakerWorld
              </a>
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
