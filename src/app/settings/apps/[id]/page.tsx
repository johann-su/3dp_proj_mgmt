import { notFound, redirect } from "next/navigation";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { apps, user } from "@/db/schema";
import { getSession, signInRedirect } from "@/lib/auth";
import { isAdmin } from "@/lib/roles";
import { isVerifiedRef, parseStoredManifest, verifiedApp } from "@/lib/apps/verified";
import { verifiedUpdate } from "@/lib/apps/verified/load";
import { grantedPermissions } from "@/lib/apps/permissions";
import { appNetwork, appReachability } from "@/lib/apps/reachability";
import { AppDetail, type AppDetailView } from "./app-detail";

export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// One app's page under Settings → Apps: what it can do, where members find it, and its settings (enable, update or edit, refresh icon, remove). Admin-only like the rest of Settings → Apps.
export default async function AppSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) redirect(await signInRedirect());
  if (!isAdmin(session.user.role)) redirect("/settings");

  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const app = await db.query.apps.findFirst({ where: eq(apps.id, id) });
  if (!app) notFound();
  const addedBy = app.createdBy
    ? await db.query.user.findFirst({ where: eq(user.id, app.createdBy), columns: { name: true } })
    : null;

  const manifest = parseStoredManifest(app.manifest, app.manifestUrl);
  const permissions = grantedPermissions(app.permissions);
  const view: AppDetailView = {
    id: app.id,
    name: app.name,
    description: app.description,
    icon: app.icon,
    enabled: app.enabled,
    kind: manifest?.verified ? "verified" : app.manifestUrl ? "third-party" : "manual",
    origin: app.origin,
    startUrlTemplate: app.startUrlTemplate,
    urlTemplate: app.urlTemplate,
    extensions: app.extensions,
    permissions,
    // Offered by the manifest, not approved: shown so the admin knows they can turn them on in an update.
    declined: manifest ? manifest.optional.filter((p) => !permissions.includes(p)) : [],
    offered: manifest?.optional ?? [],
    manifestName: manifest?.name ?? null,
    manifestUrl: app.manifestUrl,
    // Where the manifest is read from, as a link: a verified app's repository file, or the address it was installed from.
    manifestLink: isVerifiedRef(app.manifestUrl)
      ? (verifiedApp(app.manifestUrl.slice("verified:".length).split("@")[0])?.manifest ?? null)
      : app.manifestUrl,
    publishedBySite: manifest?.publishedBySite ?? false,
    version: manifest?.version ?? null,
    license: manifest?.license ?? null,
    source: manifest?.source ?? null,
    homepage: manifest?.homepage ?? null,
    docs: manifest?.docs ?? null,
    deploy: manifest?.deploy ?? null,
    update: await verifiedUpdate(app),
    // Not awaited, so they stream in. Checked fresh here, because this is where an admin reloads after fixing a deployment.
    reachability: appReachability(app, { fresh: true }),
    network: appNetwork(app),
    addedBy: addedBy?.name ?? null,
    createdAt: app.createdAt.toISOString(),
    updatedAt: app.updatedAt.toISOString(),
  };

  return <AppDetail app={view} />;
}
