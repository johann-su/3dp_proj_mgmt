import { redirect } from "next/navigation";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { apps } from "@/db/schema";
import { getSession, signInRedirect } from "@/lib/auth";
import { isAdmin } from "@/lib/roles";
import { parseStoredManifest } from "@/lib/apps/verified";
import { verifiedListings, verifiedUpdate } from "@/lib/apps/verified/load";
import { appReachability } from "@/lib/apps/reachability";
import { AppsOverview, type AppTile } from "./apps-overview";
import type { VerifiedItem } from "./manifest-install";

export const dynamic = "force-dynamic";

// Admin-only overview of the installed apps, as tiles that open each app's page (./[id]). Adding one happens in the Add app dialog. See docs/architecture/apps.md.
export default async function AppsSettingsPage() {
  const session = await getSession();
  if (!session) redirect(await signInRedirect());
  if (!isAdmin(session.user.role)) redirect("/settings");

  const rows = await db.query.apps.findMany({ orderBy: asc(apps.name) });

  // Verified apps' repositories are read through a short cache (src/lib/apps/verified/load.ts), so this costs a fetch per app now and then, not per view.
  const [tiles, listings] = await Promise.all([
    Promise.all(
      rows.map(async (app): Promise<AppTile> => {
        const manifest = parseStoredManifest(app.manifest, app.manifestUrl);
        return {
          id: app.id,
          name: app.name,
          icon: app.icon,
          enabled: app.enabled,
          kind: manifest?.verified ? "verified" : app.manifestUrl ? "third-party" : "manual",
          host: new URL(app.origin).host,
          updateAvailable: (await verifiedUpdate(app)) !== null,
          // Not awaited: a dead app costs its tile a late line, not the page a timeout. Cached (src/lib/apps/reachability.ts).
          reachability: appReachability(app),
        };
      }),
    ),
    verifiedListings(),
  ]);
  const verified: VerifiedItem[] = listings.map((listing) => ({
    ...listing,
    installed: rows.some((app) => app.manifestUrl === listing.ref || app.manifestUrl?.startsWith(`${listing.ref}@`)),
  }));

  return <AppsOverview apps={tiles} verified={verified} />;
}
