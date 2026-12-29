"use client";

// The models an app made, newest first, each linking to its model page and reopening in the app on the file it saved (chosen server-side, see src/lib/apps/reopen.ts). Reopening mints the same link as the file's download menu (appLaunchUrl), so the app can save versions back when it's allowed to.

import Link from "next/link";
import { Box, ExternalLink } from "lucide-react";
import { appLaunchUrl } from "@/app/models/app-actions";
import { CoverImage } from "@/components/cover-image";
import { Button } from "@/components/ui/button";
import { formatDate } from "@/lib/format";
import { openMinted } from "../open-app-button";

export type MadeModel = {
  id: string;
  title: string;
  // The owner's name, or null for the viewer's own models.
  by: string | null;
  createdAt: string;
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
            <Link href={`/models/${model.id}`} prefetch={false} className="truncate font-medium hover:underline">
              {model.title}
            </Link>
            <span className="text-sm text-muted-foreground">
              {model.by ?? "You"}, {formatDate(new Date(model.createdAt))}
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
