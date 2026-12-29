"use server";

import { randomUUID } from "node:crypto";
import { and, eq, isNotNull } from "drizzle-orm";
import { db } from "@/db";
import { apps } from "@/db/schema";
import { appUrl } from "@/lib/app-url";
import { getSession } from "@/lib/auth";
import { logger } from "@/lib/logger";
import { returnGrantKey, signReturnGrant } from "@/lib/apps/return-grant";
import { checkStartTemplate, expandUrlTemplate } from "@/lib/apps/template";
import { grantedPermissions, launchCanSave } from "@/lib/apps/permissions";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The Apps page's Open button for an app that saves back: mints a save-back grant with no model, so the app's first save (mode=new) creates one, owned by the member who clicked. Minted on click, like the file links (src/app/models/app-actions.ts), so a page left open still works. Apps that can't save from a start (no {returnUrl}, or create-models not approved) are plain links on the page and never call this.
export async function appStartUrl(appId: string): Promise<{ url: string } | { error: string }> {
  const session = await getSession();
  if (!session) return { error: "You must be signed in" };
  if (!UUID_RE.test(appId)) return { error: "App not found" };

  const app = await db.query.apps.findFirst({
    where: and(eq(apps.id, appId), eq(apps.enabled, true), isNotNull(apps.startUrlTemplate)),
  });
  if (!app?.startUrlTemplate) return { error: "App not found" };

  const template = checkStartTemplate(app.startUrlTemplate);
  if (!template.ok || template.origin !== app.origin) {
    return { error: `${app.name} is misconfigured — ask an admin to check it under Settings → Apps` };
  }

  const launchId = randomUUID();
  // Without create-models the app starts as a plain link: {returnUrl} expands to nothing.
  const savesBack = template.savesBack && launchCanSave("start", grantedPermissions(app.permissions));
  const returnUrl = savesBack
    ? appUrl(
        `/api/apps/return/${
          signReturnGrant(
            {
              appId: app.id,
              launchId,
              kind: "start",
              modelId: null,
              fileId: null,
              userId: session.user.id,
            },
            returnGrantKey(),
          ).token
        }`,
      ).href
    : undefined;

  const url = expandUrlTemplate(template.template, { returnUrl });
  // Belt and braces before handing the browser a URL that carries a grant: checkStartTemplate already proved no value moves it off the app's origin.
  if (new URL(url).origin !== app.origin) return { error: "App not found" };

  logger.info(
    { appId: app.id, launchId, userId: session.user.id, saveBack: savesBack },
    "Started an app",
  );
  return { url };
}
