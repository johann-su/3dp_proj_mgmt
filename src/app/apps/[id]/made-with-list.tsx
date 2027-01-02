"use client";

// The models an app saved to (created, or opened on and saved back to), most recent save first, each linking to its model page and reopening in the app on the file it saved (chosen server-side, see src/lib/apps/reopen.ts). Reopening mints the same link as the file's download menu (appLaunchUrl), so the app can save versions back when it's allowed to.

import Link from "next/link";
import { Box, ExternalLink } from "lucide-react";
import { appLaunchUrl } from "@/app/models/app-actions";
import { CoverImage } from "@/components/cover-image";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { openMinted } from "../open-app-button";

export type MadeModel = {
  id: string;
  title: string;
  // The owner's name, or null for the viewer's own models.
  by: string | null;
  // The app saved onto a model that already existed, rather than creating it.
  edited: boolean;
  // The app's latest save to it.
  savedAt: string;
  cover: { src: string; animated: boolean; video: boolean } | null;
  // The file to hand back to the app; null when the app doesn't open files or the model holds none it opens.
  reopenFileId: string | null;
};

export function MadeWithList({ appId, appName, models }: { appId: string; appName: string; models: MadeModel[] }) {
  return (
    <ul className="divide-y rounded-lg border">
      {models.map((model) => (
        <li key={model.id} className="flex items-center gap-3 px-3 py-2.5">
          <Link
            href={`/models/${model.id}`}
            prefetch={false}
            className="relative flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-md bg-muted"
            tabIndex={-1}
            aria-hidden
          >
            {model.cover ? (
              <CoverImage
                src={model.cover.src}
                alt=""
                animated={model.cover.animated}
                video={model.cover.video}
                sizes="48px"
                className="object-cover"
              />
            ) : (
              <Box className="size-5 text-muted-foreground/60" />
            )}
          </Link>
          <div className="grid min-w-0 flex-1 gap-0.5">
            <div className="flex min-w-0 items-center gap-2">
              <Link href={`/models/${model.id}`} prefetch={false} className="truncate font-medium hover:underline">
                {model.title}
              </Link>
              {model.edited && (
                <Badge variant="outline" className="shrink-0 text-[11px] font-normal">
                  Edited
                </Badge>
              )}
            </div>
            <span className="text-sm text-muted-foreground">
              Saved {formatDate(new Date(model.savedAt))}
              {model.by && ` · by ${model.by}`}
            </span>
          </div>
          {model.reopenFileId && (
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                void openMinted(
                  () => appLaunchUrl(appId, model.reopenFileId!),
                  `Couldn't open ${model.title} in ${appName}`,
                )
              }
            >
              <ExternalLink className="size-4" />
              Open in {appName}
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}
