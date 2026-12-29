import { redirect } from "next/navigation";
import { asc } from "drizzle-orm";
import { db } from "@/db";
import { apps } from "@/db/schema";
import { getSession, signInRedirect } from "@/lib/auth";
import { isAdmin } from "@/lib/roles";
import { launchSavesBack } from "@/lib/apps/template";
import { grantedPermissions } from "@/lib/apps/permissions";
import {
  firstPartyIds,
  firstPartyRef,
  loadFirstParty,
  needsAddress,
  parseStoredManifest,
} from "@/lib/apps/first-party";
import { AppsSettings } from "./apps-settings";

export const dynamic = "force-dynamic";

// Admin-only: the external web tools members can open model files in (and, if allowed, save results back from). See docs/architecture/apps.md.
export default async function AppsSettingsPage() {
  const session = await getSession();
  if (!session) redirect(await signInRedirect());
  if (!isAdmin(session.user.role)) redirect("/settings");

  const rows = await db.query.apps.findMany({ orderBy: asc(apps.name) });

  return (
    <div className="max-w-2xl">
      <h1 className="text-lg font-semibold mb-1">Apps</h1>
      <p className="text-sm text-muted-foreground mb-6">
        Web tools members can start from the Apps page, open a model file in
        from the file&apos;s download menu, or both. Install one from the
        manifest it publishes, and approve what it may do. An opened file reaches the
        app through a link that works for 10 minutes. If a URL includes{" "}
        <code>{"{returnUrl}"}</code>, the app can also save files back, as the
        member who opened it, for up to 12 hours: started from the Apps page,
        its first save creates a model; opened from a file, it saves onto that
        model. Every save is a version in the model&apos;s history. Only add
        apps you trust with your catalog&apos;s files.
      </p>
      <AppsSettings
        included={firstPartyIds().flatMap((id) => {
          // A self-hosted app is loaded at a stand-in address just to read its name and description; the real one is entered at install.
          const selfHosted = needsAddress(id);
          const loaded = loadFirstParty(firstPartyRef(id, selfHosted ? "https://example.invalid/" : null));
          if ("error" in loaded) return [];
          const ref = firstPartyRef(id, null);
          return [
            {
              url: ref,
              name: loaded.manifest.name,
              description: loaded.manifest.description,
              needsAddress: selfHosted,
              installed: rows.some((app) => app.manifestUrl === ref || app.manifestUrl?.startsWith(`${ref}@`)),
            },
          ];
        })}
        apps={rows.map((app) => {
          // The approved copy, for its licence and source link.
          const manifest = parseStoredManifest(app.manifest, app.manifestUrl);
          return {
            id: app.id,
            name: app.name,
            description: app.description,
            startUrlTemplate: app.startUrlTemplate,
            urlTemplate: app.urlTemplate,
            origin: app.origin,
            extensions: app.extensions,
            enabled: app.enabled,
            startSavesBack: launchSavesBack(app, "start"),
            openSavesBack: launchSavesBack(app, "file"),
            permissions: grantedPermissions(app.permissions),
            manifestUrl: app.manifestUrl,
            publishedBySite: manifest?.publishedBySite ?? false,
            firstParty: manifest?.firstParty ?? false,
            license: manifest?.license ?? null,
            source: manifest?.source ?? null,
          };
        })}
      />
    </div>
  );
}
