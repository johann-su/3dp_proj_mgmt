// An app's tile picture (Settings → Apps, the Apps page): the icon the server fetched and stored as a data URL (src/lib/apps/icon.ts), or the first letter of the app's name on a tile coloured from that name, so apps without an icon stay distinguishable.

import { cn } from "@/lib/utils";

const TINTS = [
  "bg-sky-500/15 text-sky-600 dark:text-sky-300",
  "bg-violet-500/15 text-violet-600 dark:text-violet-300",
  "bg-emerald-500/15 text-emerald-600 dark:text-emerald-300",
  "bg-amber-500/15 text-amber-700 dark:text-amber-300",
  "bg-rose-500/15 text-rose-600 dark:text-rose-300",
  "bg-teal-500/15 text-teal-600 dark:text-teal-300",
];

function tint(name: string): string {
  let hash = 0;
  for (const ch of name) hash = (hash * 31 + ch.charCodeAt(0)) | 0;
  return TINTS[Math.abs(hash) % TINTS.length];
}

export function AppIcon({
  name,
  icon,
  className,
}: {
  name: string;
  // A data:image URL: only those are shown, so a stored value can never make the browser contact another site.
  icon: string | null;
  className?: string;
}) {
  if (icon?.startsWith("data:image/")) {
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={icon} alt="" aria-hidden className={cn("shrink-0 object-contain", className)} />;
  }
  return (
    <div
      aria-hidden
      className={cn(
        "flex shrink-0 items-center justify-center font-semibold",
        tint(name),
        className,
      )}
    >
      {name.trim().charAt(0).toUpperCase() || "?"}
    </div>
  );
}
