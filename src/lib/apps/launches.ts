// The save-back route's bookkeeping. app_launches is what keeps "a launch creates at most one model" (the rules are in ./save-plan.ts): only launches that save with mode=new get a row. app_models records every model an app saved to, created or not, for the app's page under /apps.

import { and, eq, isNull, sql } from "drizzle-orm";
import { db } from "@/db";
import { appLaunches, appModels } from "@/db/schema";
import type { LaunchRecord } from "./save-plan";

// A claim with no model after this long belongs to a request that died mid-save (crash, timeout); the next mode=new takes it over instead of answering "in progress" until the grant expires.
const STALE_CLAIM_MINUTES = 5;

export async function readLaunch(launchId: string): Promise<LaunchRecord> {
  const row = await db.query.appLaunches.findFirst({
    where: eq(appLaunches.id, launchId),
    columns: { modelId: true, fileId: true, claimedAt: true },
  });
  if (!row) return null;
  if (row.modelId) return { modelId: row.modelId, fileId: row.fileId };
  // An abandoned claim reads as "nothing created yet", so the planner allows a new attempt; claimLaunch then takes it over.
  const stale = Date.now() - row.claimedAt.getTime() > STALE_CLAIM_MINUTES * 60_000;
  return stale ? null : { modelId: null };
}

// Claims the launch for creating its model, in one statement so two concurrent mode=new requests can't both win. True when this request may create.
export async function claimLaunch(claim: {
  launchId: string;
  appId: string;
  userId: string;
}): Promise<boolean> {
  const rows = await db
    .insert(appLaunches)
    .values({ id: claim.launchId, appId: claim.appId, userId: claim.userId })
    .onConflictDoUpdate({
      target: appLaunches.id,
      set: { claimedAt: sql`now()` },
      setWhere: sql`${appLaunches.modelId} is null and ${appLaunches.claimedAt} < now() - make_interval(mins => ${STALE_CLAIM_MINUTES})`,
    })
    .returning({ id: appLaunches.id });
  return rows.length > 0;
}

export async function completeLaunch(launchId: string, modelId: string, fileId: string) {
  await db
    .update(appLaunches)
    .set({ modelId, fileId })
    .where(eq(appLaunches.id, launchId));
}

// The creation failed: free the launch so the app can retry.
export async function releaseLaunch(launchId: string) {
  await db
    .delete(appLaunches)
    .where(and(eq(appLaunches.id, launchId), isNull(appLaunches.modelId)));
}

// A later save of this launch wrote a model file onto the model it created: that file is now what a replace through the launch's original returnUrl swaps out. A no-op for launches that never created a model.
export async function noteLaunchSave(launchId: string, modelId: string, fileId: string) {
  await db
    .update(appLaunches)
    .set({ fileId })
    .where(and(eq(appLaunches.id, launchId), eq(appLaunches.modelId, modelId)));
}

// A save by `appId` onto `modelId` succeeded: the model is now listed on the app's page, newest save first. `fileId` is the model file just saved (null for an image, PDF or video, which leaves the file to reopen as it was); `created` marks the save that created the model, and sticks.
export async function recordAppSave(save: {
  appId: string;
  modelId: string;
  fileId: string | null;
  created: boolean;
}) {
  await db
    .insert(appModels)
    .values(save)
    .onConflictDoUpdate({
      target: [appModels.appId, appModels.modelId],
      set: {
        savedAt: sql`now()`,
        ...(save.fileId ? { fileId: save.fileId } : {}),
        ...(save.created ? { created: true } : {}),
      },
    });
}
