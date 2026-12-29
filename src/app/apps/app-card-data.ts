// What the members' Apps pages (./page.tsx and ./[id]/page.tsx) know about an enabled app: how its Open button starts it and whether it opens files. Shared so the directory and an app's own page never disagree.

import type { apps } from "@/db/schema";
import { expandUrlTemplate, launchSavesBack } from "@/lib/apps/template";
import { grantedPermissions, launchCanSave, type AppPermission } from "@/lib/apps/permissions";

export type AppCardData = {
  id: string;
  name: string;
  icon: string | null;
  description: string;
  // A start URL that hands out nothing, opened as a plain link.
  startHref: string | null;
  // A start URL with {returnUrl}: its link is minted on click.
  startSavesBack: boolean;
  // Whether it is offered in model files' menus, and for which types.
  opensFiles: boolean;
  extensions: string[];
  permissions: AppPermission[];
};

export function appCardData(app: typeof apps.$inferSelect): AppCardData {
  const permissions = grantedPermissions(app.permissions);
  const startSavesBack = launchSavesBack(app, "start") && launchCanSave("start", permissions);
  return {
    id: app.id,
    name: app.name,
    icon: app.icon,
    description: app.description,
    // A start that can't save carries no token, so it goes to the page as a plain link, with {returnUrl} (if the template has one) expanded to nothing. One that can save is minted on click (appStartUrl).
    startHref: app.startUrlTemplate && !startSavesBack ? expandUrlTemplate(app.startUrlTemplate, {}) : null,
    startSavesBack,
    opensFiles: app.urlTemplate !== null && permissions.includes("open-files"),
    extensions: app.extensions,
    permissions,
  };
}
