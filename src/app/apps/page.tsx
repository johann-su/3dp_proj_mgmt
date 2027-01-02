import { redirect } from "next/navigation";
import { count, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { appModels, models, user } from "@/db/schema";
import { getSession, signInRedirect } from "@/lib/auth";
import { listEnabledApps } from "@/lib/apps/registry";
import { appNetwork } from "@/lib/apps/reachability";
import { isAdmin } from "@/lib/roles";
import { appCardData } from "./app-card-data";
import { AppsDirectory } from "./apps-directory";

export const dynamic = "force-dynamic";

// The Apps page: every enabled app (Settings → Apps), as the entry point for those that start without a file and as a directory of those that open one. Members only, like the rest of the catalog: an app receives catalog files. See docs/architecture/apps.md.
export default async function AppsPage() {
  const session = await getSession();
  if (!session) redirect(await signInRedirect());

  const rows = await listEnabledApps();
  const viewerIsAdmin = isAdmin(session.user.role);
  // The empty page tells a member who can add apps. On an instance with no admin at all, nobody can, and the fix is the bootstrap variable (see ensureInitialAdmin).
  const noAdmin =
    rows.length === 0 && !viewerIsAdmin
      ? ((await db.select({ n: count() }).from(user).where(eq(user.role, "admin")))[0]?.n ?? 0) === 0
      : false;

  // How many live models each app saved to (created or edited): its card links them to its page.
  const made = rows.length
    ? await db
        .select({ appId: appModels.appId, n: count() })
        .from(appModels)
        .innerJoin(models, eq(models.id, appModels.modelId))
        .where(isNull(models.deletedAt))
        .groupBy(appModels.appId)
    : [];

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="text-2xl font-semibold mb-1">Apps</h1>
      <p className="text-sm text-muted-foreground mb-6">
        Web tools that work with this catalog. They run on their own sites and open in a new tab.
      </p>
      <AppsDirectory
        viewer={viewerIsAdmin ? "admin" : noAdmin ? "no-admin" : "member"}
        viewerEmail={session.user.email}
        apps={rows.map((app) => ({
          ...appCardData(app),
          modelCount: made.find((m) => m.appId === app.id)?.n ?? 0,
          // Not awaited: a card on a local network streams its note in when the lookup answers.
          network: appNetwork(app),
        }))}
      />
    </div>
  );
}
