import type { NextRequest } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { apps, modelFiles, models, user } from "@/db/schema";
import { appUrl } from "@/lib/app-url";
import { appCorsHeaders, RETURN_PREFLIGHT_HEADERS } from "@/lib/apps/cors";
import {
  claimLaunch,
  completeLaunch,
  noteLaunchSave,
  readLaunch,
  recordAppSave,
  releaseLaunch,
} from "@/lib/apps/launches";
import { enabledAppOrigins } from "@/lib/apps/registry";
import {
  returnGrantKey,
  signReturnGrant,
  verifyReturnGrant,
  type ReturnGrant,
} from "@/lib/apps/return-grant";
import { APPS_CONTRACT_VERSION, parseReturnRequest } from "@/lib/apps/return-request";
import { allowedModes, planSave, requiredPermission, type LaunchRecord } from "@/lib/apps/save-plan";
import { APP_PERMISSIONS, grantedPermissions, launchCanSave, type AppPermission } from "@/lib/apps/permissions";
import { launchSavesBack } from "@/lib/apps/template";
import {
  ACCEPTED_MODEL_EXTENSIONS,
  contentTypeForFilename,
  IMAGE_EXTENSIONS,
  MAX_FILE_BYTES,
  PDF_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from "@/lib/file-kind";
import { logger } from "@/lib/logger";
import { createModelFromFile, saveFileToModel, type MutationError } from "@/lib/model-mutations";
import { deleteS3Keys } from "@/lib/model-versions";
import { stageIncoming, type StagedFile } from "@/lib/storage";
import { isStlFilename, MAX_STL_BYTES, StlError } from "@/lib/stl-to-3mf";
import { reportError } from "@/lib/telemetry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// An app's `{returnUrl}`: the one place an app writes to the catalog. The grant in the path is the whole credential (src/lib/apps/return-grant.ts): the launching member, for 12 hours, either the model it names or (from the Apps page) at most one model it creates. Everything it stands for is re-checked on every request, so disabling the app, removing `{returnUrl}` from its URL, deleting the user or trashing the model takes effect at once.
//
//   GET     what a save would go to, and which modes work right now
//   POST    ?filename=<name>[&mode=new|add|replace][&title=…], raw bytes as the body → 201
//   OPTIONS CORS preflight (the POST's raw body makes browsers send one)
//
// What a POST does is decided by planSave (src/lib/apps/save-plan.ts); this file loads its inputs and carries it out. The app calls the route from its own web page, so responses carry CORS headers for the app's origin only (src/lib/apps/cors.ts). Contract for app authors: docs/integrations/apps.mdx. Design notes: docs/architecture/apps.md.

type Params = { params: Promise<{ grant: string }> };

type AppRow = {
  id: string;
  name: string;
  startUrlTemplate: string | null;
  urlTemplate: string | null;
  origin: string;
  enabled: boolean;
  permissions: string[];
};

type Context = { grant: ReturnGrant | null; app: AppRow | null };

async function loadContext(token: string): Promise<Context> {
  const grant = verifyReturnGrant(token, returnGrantKey());
  if (!grant) return { grant: null, app: null };
  const app =
    (await db.query.apps.findFirst({
      where: eq(apps.id, grant.appId),
      columns: {
        id: true,
        name: true,
        startUrlTemplate: true,
        urlTemplate: true,
        origin: true,
        enabled: true,
        permissions: true,
      },
    })) ?? null;
  return { grant, app };
}

// The grant's own app may read the answers, errors included, so it can show the user why a save failed. When the grant itself is bad (expired, mangled) there is no app to go by, so any enabled app's page may read the refusal.
async function corsHeaders(req: NextRequest, ctx: Context): Promise<Record<string, string>> {
  const origin = req.headers.get("origin");
  if (!origin) return { Vary: "Origin" };
  const allowed = ctx.app ? [ctx.app.origin] : ctx.grant ? [] : await enabledAppOrigins();
  return appCorsHeaders(origin, allowed);
}

// Every answer, errors included, carries the contract version.
function json(body: Record<string, unknown>, status: number, cors: Record<string, string>): Response {
  return Response.json(
    { version: APPS_CONTRACT_VERSION, ...body },
    { status, headers: { "Cache-Control": "no-store", ...cors } },
  );
}

type Refusal = { status: number; code: string; error: string };

type Checked = {
  grant: ReturnGrant;
  app: AppRow;
  actor: { id: string; role: string };
  permissions: AppPermission[];
};

async function checkGrant(ctx: Context): Promise<Checked | Refusal> {
  const { grant, app } = ctx;
  if (!grant) {
    return {
      status: 401,
      code: "unauthorized",
      error: "This return link is invalid or has expired — open the app from the catalog again",
    };
  }
  const permissions = grantedPermissions(app?.permissions);
  if (!app?.enabled || !launchSavesBack(app, grant.kind) || !launchCanSave(grant.kind, permissions)) {
    return {
      status: 403,
      code: "forbidden",
      error: "This app may no longer save to the catalog (an admin disabled it or turned off saving)",
    };
  }
  const actor = await db.query.user.findFirst({
    where: eq(user.id, grant.userId),
    columns: { id: true, role: true },
  });
  if (!actor) {
    return { status: 401, code: "unauthorized", error: "The account that opened this app is gone" };
  }
  return { grant, app, actor, permissions };
}

// The approved permission a planned save needs, checked before anything is written (see requiredPermission).
function forbidden(plan: ReturnType<typeof planSave>, launch: LaunchRecord, permissions: readonly AppPermission[]): Refusal | null {
  const needed = requiredPermission(plan, launch);
  if (!needed || permissions.includes(needed)) return null;
  return {
    status: 403,
    code: "forbidden",
    error: `This app isn't allowed to do that here: it needs the "${needed}" permission (${APP_PERMISSIONS[needed].label.toLowerCase()}), which an admin hasn't approved`,
  };
}

async function liveModel(id: string) {
  return (
    (await db.query.models.findFirst({
      where: and(eq(models.id, id), isNull(models.deletedAt)),
      columns: { id: true, title: true },
    })) ?? null
  );
}

// A file a replace may swap out: a model file of this model, and not a generated variant (those are excluded from snapshots, so replacing one would lose it for good).
async function replaceableFile(modelId: string, fileId: string) {
  return (
    (await db.query.modelFiles.findFirst({
      where: and(
        eq(modelFiles.id, fileId),
        eq(modelFiles.modelId, modelId),
        eq(modelFiles.kind, "model"),
        isNull(modelFiles.generatedFromId),
      ),
      columns: { id: true, filename: true },
    })) ?? null
  );
}

// What a replace swaps out right now: the grant's file once it names a model, otherwise the file the launch last saved onto the model it created.
function replaceTarget(grant: ReturnGrant, launch: LaunchRecord): string | null {
  if (grant.modelId) return grant.fileId;
  return launch?.modelId ? launch.fileId : null;
}

const modelInfo = (m: { id: string; title: string }) => ({
  id: m.id,
  title: m.title,
  url: appUrl(`/models/${m.id}`).href,
});

// A grant for the next save: same app, launch, user and expiry (saving can't stretch a grant past its first 12 hours), aimed at `modelId` and the file a replace should swap out.
function nextReturnUrl(grant: ReturnGrant, modelId: string, fileId: string | null): string {
  const next = signReturnGrant(
    { ...grant, modelId, fileId, exp: grant.exp },
    returnGrantKey(),
  );
  return appUrl(`/api/apps/return/${next.token}`).href;
}

export async function OPTIONS(req: NextRequest, { params }: Params) {
  const ctx = await loadContext((await params).grant);
  const cors = await corsHeaders(req, ctx);
  const granted = "Access-Control-Allow-Origin" in cors;
  return new Response(null, {
    status: 204,
    headers: granted ? { ...cors, ...RETURN_PREFLIGHT_HEADERS } : cors,
  });
}

export async function GET(req: NextRequest, { params }: Params) {
  const ctx = await loadContext((await params).grant);
  const cors = await corsHeaders(req, ctx);
  const checked = await checkGrant(ctx);
  if ("status" in checked) {
    return json({ error: checked.error, code: checked.code }, checked.status, cors);
  }
  const { grant, app, permissions } = checked;

  const launch = await readLaunch(grant.launchId);
  const modelId = grant.modelId ?? (launch?.modelId || null);
  const model = modelId ? await liveModel(modelId) : null;
  if (modelId && !model) {
    return json({ error: "The model is gone or in the trash", code: "not_found" }, 404, cors);
  }
  const targetId = replaceTarget(grant, launch);
  const file = model && targetId ? await replaceableFile(model.id, targetId) : null;

  return json(
    {
      app: { name: app.name },
      // Null until the first save of a launch from the Apps page creates the model.
      model: model ? modelInfo(model) : null,
      // What mode=replace would swap out.
      file,
      modes: allowedModes(grant, launch, file !== null, permissions),
      expiresAt: new Date(grant.exp * 1000).toISOString(),
      // An .stl is stored as the .3mf it is converted to, under its own, lower limit.
      accepts: {
        model: ACCEPTED_MODEL_EXTENSIONS,
        image: IMAGE_EXTENSIONS,
        pdf: PDF_EXTENSIONS,
        video: VIDEO_EXTENSIONS,
      },
      maxBytes: MAX_FILE_BYTES,
      maxStlBytes: MAX_STL_BYTES,
    },
    200,
    cors,
  );
}

export async function POST(req: NextRequest, { params }: Params) {
  const ctx = await loadContext((await params).grant);
  const cors = await corsHeaders(req, ctx);
  const refuse = (status: number, code: string, error: string, extra: Record<string, unknown> = {}) =>
    json({ error, code, ...extra }, status, cors);

  const checked = await checkGrant(ctx);
  if ("status" in checked) return refuse(checked.status, checked.code, checked.error);
  const { grant, app, actor, permissions } = checked;

  const parsed = parseReturnRequest(req.nextUrl.searchParams);
  if (!parsed.ok) return refuse(400, "invalid_request", parsed.error);
  const { filename, kind, mode, title } = parsed.request;

  // The same answer for a repeat mode=new whether it is caught here or by the claim below.
  const conflict = async (plan: ReturnType<typeof planSave>) => {
    if (plan.action !== "refuse") throw new Error("not a refusal");
    const target = plan.continueWith;
    const model = target ? await liveModel(target.modelId) : null;
    return refuse(plan.status, "conflict", plan.error, {
      ...(model && target
        ? { model: modelInfo(model), returnUrl: nextReturnUrl(grant, model.id, target.fileId) }
        : {}),
    });
  };

  const launch = await readLaunch(grant.launchId);
  const plan = planSave(grant, launch, mode);
  if (plan.action === "refuse") return conflict(plan);
  const denied = forbidden(plan, launch, permissions);
  if (denied) return refuse(denied.status, denied.code, denied.error);

  // Check the target before reading the body, so an app doesn't upload a large file into a refusal.
  let model: { id: string; title: string } | null = null;
  let replaced: { id: string; filename: string } | null = null;
  if (plan.action === "save") {
    model = await liveModel(plan.modelId);
    if (!model) return refuse(404, "not_found", "The model is gone or in the trash");
    if (plan.replaceFileId) {
      replaced = await replaceableFile(model.id, plan.replaceFileId);
      if (!replaced) {
        return refuse(
          409,
          "conflict",
          "The file to replace is no longer on the model (it was replaced or removed). Save with mode=add, or use the returnUrl from your last save's response",
        );
      }
    }
  }

  const staged = await stageBody(req, filename, isStlFilename(filename) ? MAX_STL_BYTES : MAX_FILE_BYTES[kind]);
  if ("status" in staged) return refuse(staged.status, staged.code, staged.error);
  // Nothing references a staged object until the save commits, so on any refusal from here on it can go.
  const discardStaged = () =>
    deleteS3Keys([staged.key]).catch((err) =>
      reportError("App save-back: removing an unused upload failed", err),
    );
  const upload = { ...staged, kind };

  let result: { modelId: string; fileId: string } | MutationError;
  if (plan.action === "create") {
    // Claimed in one statement, so two concurrent first saves can't both create a model.
    if (!(await claimLaunch({ launchId: grant.launchId, appId: app.id, userId: actor.id }))) {
      await discardStaged();
      return conflict(planSave(grant, await readLaunch(grant.launchId), mode));
    }
    try {
      result = await createModelFromFile(actor, {
        title: title ?? (filename.replace(/\.[^.]+$/, "") || filename),
        description: `Made with ${app.name}.`,
        file: upload,
      });
    } catch (err) {
      reportError("App save-back: creating the model failed", err);
      await discardStaged();
      await releaseLaunch(grant.launchId);
      return refuse(500, "internal", "Saving failed — try again");
    }
    if ("error" in result) await releaseLaunch(grant.launchId);
    else await completeLaunch(grant.launchId, result.modelId, result.fileId);
  } else {
    try {
      result = await saveFileToModel(actor, {
        modelId: plan.modelId,
        file: upload,
        replaceFileId: plan.replaceFileId,
      });
    } catch (err) {
      reportError("App save-back: saving the file failed", err);
      await discardStaged();
      return refuse(500, "internal", "Saving failed — try again");
    }
    if (!("error" in result) && kind === "model") {
      await noteLaunchSave(grant.launchId, result.modelId, result.fileId);
    }
  }

  if ("error" in result) {
    await discardStaged();
    // A replace target that vanished between the check above and the save is the same conflict as above.
    if (result.code === "not_found" && mode === "replace") return refuse(409, "conflict", result.error);
    if (result.code === "not_found") return refuse(404, "not_found", result.error);
    if (result.code === "forbidden") return refuse(403, "forbidden", result.error);
    return refuse(400, "invalid_request", result.error);
  }

  // Lists the model on the app's page. The save has committed, so a failure here is reported, not answered: an error would make the app retry a save that already happened.
  await recordAppSave({
    appId: app.id,
    modelId: result.modelId,
    fileId: kind === "model" ? result.fileId : null,
    created: plan.action === "create",
  }).catch((err) => reportError("App save-back: recording the model on the app's page failed", err));

  const saved = model ?? (await liveModel(result.modelId));
  logger.info(
    {
      appId: app.id,
      launchId: grant.launchId,
      modelId: result.modelId,
      fileId: result.fileId,
      userId: actor.id,
      mode,
      size: staged.size,
    },
    plan.action === "create" ? "An app created a model" : "An app saved a file onto a model",
  );

  // The next save goes through a grant aimed at the model and at the model file just saved, so a later mode=replace overwrites what this session last wrote. Adding an image or PDF leaves the replace target as it was.
  const nextFileId = kind === "model" ? result.fileId : replaceTarget(grant, launch);
  return json(
    {
      created: plan.action === "create",
      // The stored name: an .stl's is the .3mf it became.
      file: { id: result.fileId, filename: staged.filename, kind, size: staged.size },
      replaced,
      model: saved ? modelInfo(saved) : { id: result.modelId },
      returnUrl: nextReturnUrl(grant, result.modelId, nextFileId),
      expiresAt: new Date(grant.exp * 1000).toISOString(),
    },
    201,
    cors,
  );
}

// Streams the body into staging under the per-kind cap (an .stl's own, lower one: it is converted to a .3mf in memory by stageIncoming). Content-Length is optional (chunked uploads), so the cap is also enforced on the bytes as they stream past. Erroring the stream fails the put, which leaves nothing readable under the key (the BlobStore contract).
async function stageBody(
  req: NextRequest,
  filename: string,
  maxBytes: number,
): Promise<StagedFile | Refusal> {
  const tooLarge: Refusal = {
    status: 413,
    code: "payload_too_large",
    error: `${filename} is larger than ${maxBytes} bytes`,
  };
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) return tooLarge;
  if (!req.body) return { status: 400, code: "invalid_request", error: "The request body is empty" };

  let received = 0;
  let overflow = false;
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxBytes) {
        overflow = true;
        controller.error(new Error("too large"));
        return;
      }
      controller.enqueue(chunk);
    },
  });

  let staged: StagedFile;
  try {
    staged = await stageIncoming(
      filename,
      req.body.pipeThrough(limiter),
      // Never the request's Content-Type: the extension decides what the file is served as (see files.md, stored XSS).
      contentTypeForFilename(filename),
      Number.isFinite(declared) && declared > 0 ? declared : undefined,
    );
  } catch (err) {
    if (overflow) return tooLarge;
    if (err instanceof StlError) {
      return err.tooLarge ? tooLarge : { status: 400, code: "invalid_request", error: `${filename}: ${err.message}` };
    }
    reportError("App save-back: staging the upload failed", err);
    return { status: 500, code: "internal", error: "Storing the file failed — try again" };
  }
  if (staged.size === 0) {
    await deleteS3Keys([staged.key]).catch((err) =>
      reportError("App save-back: removing an empty upload failed", err),
    );
    return { status: 400, code: "invalid_request", error: "The request body is empty" };
  }
  return staged;
}
