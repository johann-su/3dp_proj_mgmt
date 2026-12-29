"use server";

import { randomUUID } from "node:crypto";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { apps, modelFiles, models } from "@/db/schema";
import { appUrl } from "@/lib/app-url";
import { getSession } from "@/lib/auth";
import { shortFileToken } from "@/lib/file-token";
import { logger } from "@/lib/logger";
import { returnGrantKey, signReturnGrant } from "@/lib/apps/return-grant";
import { appOpensFile, checkOpenTemplate, expandUrlTemplate } from "@/lib/apps/template";
import { grantedPermissions, launchCanSave } from "@/lib/apps/permissions";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Builds the link that opens one model file in a registered app (Settings → Apps; see docs/architecture/apps.md). It is minted on click, not at page render: the file token lives 10 minutes and the save-back grant 12 hours, and a model page left open for an hour must still produce a working link. The Apps page's Open button has its own action (src/app/apps/actions.ts).
// Any signed-in user may read any live model and edit it, so the checks are a session, an enabled app that opens this file type, and a model file of a non-trashed model. The save-back grant is issued to the clicking member: the app's saves are attributed to them.
export async function appLaunchUrl(
  appId: string,
  fileId: string,
): Promise<{ url: string } | { error: string }> {
  const session = await getSession();
  if (!session) return { error: "You must be signed in" };
  const refused = { error: "This file can't be opened in that app" };
  if (!UUID_RE.test(appId) || !UUID_RE.test(fileId)) return refused;

  const app = await db.query.apps.findFirst({
    where: and(eq(apps.id, appId), eq(apps.enabled, true)),
  });
  const [file] = await db
    .select({
      id: modelFiles.id,
      filename: modelFiles.filename,
      kind: modelFiles.kind,
      generatedFromId: modelFiles.generatedFromId,
      modelId: models.id,
      modelTitle: models.title,
    })
    .from(modelFiles)
    .innerJoin(models, eq(models.id, modelFiles.modelId))
    .where(and(eq(modelFiles.id, fileId), isNull(models.deletedAt)))
    .limit(1);
  const permissions = grantedPermissions(app?.permissions);
  if (
    !app?.urlTemplate ||
    !permissions.includes("open-files") ||
    !file ||
    file.kind !== "model" ||
    !appOpensFile(app.extensions, file.filename)
  ) {
    return refused;
  }

  // Templates are checked when saved. This re-check catches a stored template that a rule tightened since then would reject.
  const template = checkOpenTemplate(app.urlTemplate);
  if (!template.ok || template.origin !== app.origin) {
    return { error: `${app.name} is misconfigured — ask an admin to check it under Settings → Apps` };
  }

  // The tokened path route, so the URL's last segment is the filename: apps (like slicers) name the opened file after it and pick a parser by its extension.
  const fileUrl = appUrl(
    `/api/files/${file.id}/${shortFileToken(file.id)}/${encodeURIComponent(file.filename)}`,
  ).href;
  // The link only carries a save-back grant when the app may save; otherwise {returnUrl} expands to nothing and the app opens read-only.
  const savesBack = template.savesBack && launchCanSave("file", permissions);
  const returnUrl = savesBack
    ? appUrl(
        `/api/apps/return/${
          signReturnGrant(
            {
              appId: app.id,
              launchId: randomUUID(),
              kind: "file",
              modelId: file.modelId,
              // A generated variant can't be replaced (see saveFileToModel), so its grant only adds.
              fileId: file.generatedFromId ? null : file.id,
              userId: session.user.id,
            },
            returnGrantKey(),
          ).token
        }`,
      ).href
    : undefined;

  const url = expandUrlTemplate(template.template, {
    fileUrl,
    fileName: file.filename,
    fileId: file.id,
    modelId: file.modelId,
    modelTitle: file.modelTitle,
    modelUrl: appUrl(`/models/${file.modelId}`).href,
    returnUrl,
  });
  // checkUrlTemplate already proved that no value can move the link off the app's origin. This is belt and braces before handing the browser a URL that carries tokens.
  if (new URL(url).origin !== app.origin) return refused;

  logger.info(
    {
      appId: app.id,
      fileId: file.id,
      modelId: file.modelId,
      userId: session.user.id,
      saveBack: savesBack,
    },
    "Opened a file in an app",
  );
  return { url };
}
