// What one save-back request does, decided from the grant, what its launch already created, and the mode the app asked for. Pure, so the contract's rules are unit-tested and read in one place; the route (src/app/api/apps/return/[grant]/route.ts) only loads the inputs and carries the plan out.
//
// The rule that needs state: **a launch creates at most one model.** The first `mode=new` creates it and is recorded in app_launches. A repeat `new` (a retry after a dropped connection, or an app that kept the original returnUrl) answers 409 with a returnUrl for the model that launch already made, instead of creating a duplicate. A launch from the Apps page has no model in its grant, so its later add/replace saves find their model through that same record.

import type { AppPermission } from "./permissions";
import type { ReturnMode } from "./return-request";

// What app_launches holds for this launch: nothing yet, a creation in progress (claimed, model not saved yet), or the model it created and the model file it last saved there.
export type LaunchRecord =
  | null
  | { modelId: null }
  | { modelId: string; fileId: string | null };

export type SavePlan =
  | { action: "create" }
  | { action: "save"; modelId: string; replaceFileId: string | null }
  | {
      action: "refuse";
      status: 409;
      error: string;
      // Where the app should continue, when this launch already has a model.
      continueWith?: { modelId: string; fileId: string | null };
    };

export function planSave(
  grant: { modelId: string | null; fileId: string | null },
  launch: LaunchRecord,
  mode: ReturnMode,
): SavePlan {
  if (mode === "new") {
    if (!launch) return { action: "create" };
    if (launch.modelId === null) {
      return {
        action: "refuse",
        status: 409,
        error: "A model from this launch is being created right now — retry in a moment",
      };
    }
    return {
      action: "refuse",
      status: 409,
      error: "This launch already created a model. Continue with the returnUrl in this response",
      continueWith: { modelId: launch.modelId, fileId: launch.fileId },
    };
  }

  // The grant names its model once it has one; a launch from the Apps page finds it through the launch record.
  const fromLaunch = !grant.modelId && launch?.modelId ? launch : null;
  const modelId = grant.modelId ?? fromLaunch?.modelId ?? null;
  if (!modelId) {
    return {
      action: "refuse",
      status: 409,
      error: "There is no model to save into yet — the first save from the Apps page uses mode=new",
    };
  }
  if (mode === "add") return { action: "save", modelId, replaceFileId: null };

  const replaceFileId = grant.modelId ? grant.fileId : (fromLaunch?.fileId ?? null);
  if (!replaceFileId) {
    return {
      action: "refuse",
      status: 409,
      error: "There is no file to replace on this model — save with mode=add",
    };
  }
  return { action: "save", modelId, replaceFileId };
}

// The permission a planned save needs: creating, or saving into a model this launch created, is `create-models`; touching a model that existed before the launch is `save-versions`. Refusals need none (they write nothing).
export function requiredPermission(plan: SavePlan, launch: LaunchRecord): AppPermission | null {
  if (plan.action === "refuse") return null;
  if (plan.action === "create") return "create-models";
  return launch?.modelId && launch.modelId === plan.modelId ? "create-models" : "save-versions";
}

// The modes a save would accept right now, for GET {returnUrl}: allowed by the launch's state and by the app's approved permissions. `fileExists` is whether the replace target is still on the model (only the route can tell).
export function allowedModes(
  grant: { modelId: string | null; fileId: string | null },
  launch: LaunchRecord,
  fileExists: boolean,
  permissions: readonly AppPermission[],
): ReturnMode[] {
  return (["new", "add", "replace"] as const).filter((mode) => {
    const plan = planSave(grant, launch, mode);
    const needed = requiredPermission(plan, launch);
    return (
      plan.action !== "refuse" &&
      (mode !== "replace" || fileExists) &&
      needed !== null &&
      permissions.includes(needed)
    );
  });
}
