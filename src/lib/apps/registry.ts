// Reads of the registered apps (the `apps` table, managed under Settings → Apps). The rules about templates and file types live in ./template.ts; this file only queries.

import { and, asc, count, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { apps } from "@/db/schema";
import type { AppLaunchOption } from "./template";

// Enabled apps that open files, for the "Open in" entries on a model page's files.
export async function listLaunchableApps(): Promise<AppLaunchOption[]> {
  return db
    .select({ id: apps.id, name: apps.name, extensions: apps.extensions })
    .from(apps)
    .where(and(eq(apps.enabled, true), isNotNull(apps.urlTemplate)))
    .orderBy(asc(apps.name));
}

// Enabled apps, for the Apps page.
export async function listEnabledApps() {
  return db.query.apps.findMany({
    where: eq(apps.enabled, true),
    orderBy: asc(apps.name),
  });
}

// Whether the sidebar shows Apps: only when there is something on the page.
export async function hasEnabledApps(): Promise<boolean> {
  const [row] = await db.select({ n: count() }).from(apps).where(eq(apps.enabled, true));
  return (row?.n ?? 0) > 0;
}

// Origins of the enabled apps: the CORS allowlist for the tokened file route and the save-back route (see ./cors.ts). Queried per request, and only for cross-origin requests (those that carry an Origin header), so disabling or deleting an app takes effect at once.
export async function enabledAppOrigins(): Promise<string[]> {
  const rows = await db
    .selectDistinct({ origin: apps.origin })
    .from(apps)
    .where(eq(apps.enabled, true));
  return rows.map((r) => r.origin);
}
