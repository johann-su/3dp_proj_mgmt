import { redirect } from "next/navigation";
import { count, eq } from "drizzle-orm";
import { db } from "@/db";
import { user } from "@/db/schema";
import { getSession, signInRedirect } from "@/lib/auth";
import { listEnabledApps } from "@/lib/apps/registry";
import { expandUrlTemplate, launchSavesBack } from "@/lib/apps/template";
import { grantedPermissions, launchCanSave } from "@/lib/apps/permissions";
import { isAdmin } from "@/lib/roles";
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

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <h1 className="text-2xl font-semibold mb-1">Apps</h1>
      <p className="text-sm text-muted-foreground mb-6">
        Web tools that work with this catalog. They run on their own sites and open in a new tab.
      </p>
      <AppsDirectory
        viewer={viewerIsAdmin ? "admin" : noAdmin ? "no-admin" : "member"}
        viewerEmail={session.user.email}
        apps={rows.map((app) => {
          const permissions = grantedPermissions(app.permissions);
          const startSavesBack = launchSavesBack(app, "start") && launchCanSave("start", permissions);
          return {
            id: app.id,
            name: app.name,
            icon: app.icon,
            description: app.description,
            // A start that can't save carries no token, so it goes to the page as a plain link, with {returnUrl} (if the template has one) expanded to nothing. One that can save is minted on click (appStartUrl).
            startHref:
              app.startUrlTemplate && !startSavesBack ? expandUrlTemplate(app.startUrlTemplate, {}) : null,
            startSavesBack,
            opensFiles: app.urlTemplate !== null && permissions.includes("open-files"),
            extensions: app.extensions,
            permissions,
          };
        })}
      />
    </div>
  );
}
