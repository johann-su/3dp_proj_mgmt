import type { NextRequest } from "next/server";
import { and, eq, isNull } from "drizzle-orm";
import { db } from "@/db";
import { apps, modelFiles, models, user } from "@/db/schema";
import { appUrl } from "@/lib/app-url";
import { appCorsHeaders, RETURN_PREFLIGHT_HEADERS } from "@/lib/apps/cors";
import { enabledAppOrigins } from "@/lib/apps/registry";
import {
  returnGrantKey,
  signReturnGrant,
  verifyReturnGrant,
  type ReturnGrant,
} from "@/lib/apps/return-grant";
import { parseReturnRequest } from "@/lib/apps/return-request";
import { checkUrlTemplate } from "@/lib/apps/template";
import {
  contentTypeForFilename,
  IMAGE_EXTENSIONS,
  MAX_FILE_BYTES,
  MODEL_EXTENSIONS,
  PDF_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from "@/lib/file-kind";
import { logger } from "@/lib/logger";
import { saveFileToModel } from "@/lib/model-mutations";
import { deleteS3Keys } from "@/lib/model-versions";
import { stageStream } from "@/lib/storage";
import { reportError } from "@/lib/telemetry";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

// An app's `{returnUrl}`: the one place an app writes to the catalog. The grant in the path is the whole credential (src/lib/apps/return-grant.ts): one model, as the member who launched the app, for 12 hours. Everything it stands for is re-checked on every request, so disabling the app, deleting the user or trashing the model takes effect at once.
//
//   GET     what a save would go to (model, the opened file, expiry, accepted types)
//   POST    ?filename=<name>[&mode=add|replace], raw bytes as the body → 201
//   OPTIONS CORS preflight (the POST's raw body makes browsers send one)
//
// The app calls it from its own web page, so responses carry CORS headers for the app's origin only (src/lib/apps/cors.ts). Contract for app authors: docs/integrations/apps.mdx. Design notes: docs/architecture/apps.md.

type Params = { params: Promise<{ grant: string }> };

type AppRow = {
  id: string;
  name: string;
  urlTemplate: string;
  origin: string;
  enabled: boolean;
};

type Context = { grant: ReturnGrant | null; app: AppRow | null };

async function loadContext(token: string): Promise<Context> {
  const grant = verifyReturnGrant(token, returnGrantKey());
  if (!grant) return { grant: null, app: null };
  const app =
    (await db.query.apps.findFirst({
      where: eq(apps.id, grant.appId),
      columns: { id: true, name: true, urlTemplate: true, origin: true, enabled: true },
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

function json(
  body: unknown,
  status: number,
  cors: Record<string, string>,
  extra: Record<string, string> = {},
): Response {
  return Response.json(body, {
    status,
    headers: { "Cache-Control": "no-store", ...cors, ...extra },
  });
}

type Refusal = { status: number; code: string; error: string };

type Target = {
  grant: ReturnGrant;
  app: AppRow;
  actor: { id: string; role: string };
  model: { id: string; title: string };
  // The opened file, when it is still on the model and a "replace" may swap it out.
  file: { id: string; filename: string } | null;
};

async function resolveTarget(ctx: Context): Promise<Target | Refusal> {
  const { grant, app } = ctx;
  if (!grant) {
    return {
      status: 401,
      code: "unauthorized",
      error: "This return link is invalid or has expired — open the file from the catalog again",
    };
  }
  const template = app?.enabled ? checkUrlTemplate(app.urlTemplate) : null;
  if (!app || !template?.ok || !template.savesBack) {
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
    return { status: 401, code: "unauthorized", error: "The account that opened this file is gone" };
  }
  const model = await db.query.models.findFirst({
    where: and(eq(models.id, grant.modelId), isNull(models.deletedAt)),
    columns: { id: true, title: true },
  });
  if (!model) {
    return { status: 404, code: "not_found", error: "The model is gone or in the trash" };
  }
  const file = grant.fileId
    ? ((await db.query.modelFiles.findFirst({
        where: and(
          eq(modelFiles.id, grant.fileId),
          eq(modelFiles.modelId, model.id),
          eq(modelFiles.kind, "model"),
          isNull(modelFiles.generatedFromId),
        ),
        columns: { id: true, filename: true },
      })) ?? null)
    : null;
  return { grant, app, actor, model, file };
}

const modelUrl = (id: string) => appUrl(`/models/${id}`).href;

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
  const target = await resolveTarget(ctx);
  if ("status" in target) return json({ error: target.error, code: target.code }, target.status, cors);

  return json(
    {
      app: { name: target.app.name },
      model: { id: target.model.id, title: target.model.title, url: modelUrl(target.model.id) },
      // What mode=replace would swap out; null when the opened file is gone (or was a generated variant), so only mode=add works.
      file: target.file,
      expiresAt: new Date(target.grant.exp * 1000).toISOString(),
      accepts: {
        model: MODEL_EXTENSIONS,
        image: IMAGE_EXTENSIONS,
        pdf: PDF_EXTENSIONS,
        video: VIDEO_EXTENSIONS,
      },
      maxBytes: MAX_FILE_BYTES,
    },
    200,
    cors,
  );
}

export async function POST(req: NextRequest, { params }: Params) {
  const ctx = await loadContext((await params).grant);
  const cors = await corsHeaders(req, ctx);
  const refuse = (status: number, code: string, error: string) =>
    json({ error, code }, status, cors);

  const target = await resolveTarget(ctx);
  if ("status" in target) return refuse(target.status, target.code, target.error);

  const parsed = parseReturnRequest(req.nextUrl.searchParams);
  if (!parsed.ok) return refuse(400, "invalid_request", parsed.error);
  const { filename, kind, mode } = parsed.request;

  if (mode === "replace" && !target.file) {
    return refuse(
      409,
      "conflict",
      "The opened file is no longer on the model (it was replaced or removed). Save with mode=add, or use the returnUrl from your last save's response",
    );
  }

  const maxBytes = MAX_FILE_BYTES[kind];
  const declared = Number(req.headers.get("content-length"));
  if (Number.isFinite(declared) && declared > maxBytes) {
    return refuse(413, "payload_too_large", `${filename} is larger than ${maxBytes} bytes`);
  }
  if (!req.body) return refuse(400, "invalid_request", "The request body is empty");

  // Content-Length is optional (chunked uploads), so the cap is also enforced on the bytes as they stream past. Erroring the stream fails the put, which leaves nothing readable under the key (the BlobStore contract).
  let received = 0;
  let tooLarge = false;
  const limiter = new TransformStream<Uint8Array, Uint8Array>({
    transform(chunk, controller) {
      received += chunk.byteLength;
      if (received > maxBytes) {
        tooLarge = true;
        controller.error(new Error("too large"));
        return;
      }
      controller.enqueue(chunk);
    },
  });

  let staged;
  try {
    staged = await stageStream(
      filename,
      req.body.pipeThrough(limiter),
      // Never the request's Content-Type: the extension decides what the file is served as (see files.md, stored XSS).
      contentTypeForFilename(filename),
    );
  } catch (err) {
    if (tooLarge) {
      return refuse(413, "payload_too_large", `${filename} is larger than ${maxBytes} bytes`);
    }
    reportError("App save-back: staging the upload failed", err);
    return refuse(500, "internal", "Storing the file failed — try again");
  }
  // Nothing references a staged object until the save commits, so on any refusal from here on it can go.
  const discardStaged = () =>
    deleteS3Keys([staged.key]).catch((err) =>
      reportError("App save-back: removing an unused upload failed", err),
    );
  if (staged.size === 0) {
    await discardStaged();
    return refuse(400, "invalid_request", "The request body is empty");
  }

  const result = await saveFileToModel(target.actor, {
    modelId: target.model.id,
    file: { ...staged, kind },
    replaceFileId: mode === "replace" ? target.file?.id : null,
  });
  if ("error" in result) {
    await discardStaged();
    // A replace target that vanished between the check above and the save is the same conflict as above.
    if (result.code === "not_found" && mode === "replace") {
      return refuse(409, "conflict", result.error);
    }
    if (result.code === "not_found") return refuse(404, "not_found", result.error);
    if (result.code === "forbidden") return refuse(403, "forbidden", result.error);
    return refuse(400, "invalid_request", result.error);
  }

  logger.info(
    {
      appId: target.app.id,
      modelId: target.model.id,
      fileId: result.fileId,
      userId: target.actor.id,
      mode,
      size: staged.size,
    },
    "An app saved a file onto a model",
  );

  // The next save goes through a grant aimed at the file just saved, so a later mode=replace overwrites what this session last wrote rather than the file it first opened. It keeps the original expiry (see signReturnGrant).
  const next = signReturnGrant(
    {
      appId: target.grant.appId,
      modelId: target.grant.modelId,
      fileId: kind === "model" ? result.fileId : target.grant.fileId,
      userId: target.grant.userId,
      exp: target.grant.exp,
    },
    returnGrantKey(),
  );

  return json(
    {
      file: { id: result.fileId, filename, kind, size: staged.size },
      replaced: mode === "replace" ? target.file : null,
      model: { id: target.model.id, title: target.model.title, url: modelUrl(target.model.id) },
      returnUrl: appUrl(`/api/apps/return/${next.token}`).href,
      expiresAt: next.expiresAt.toISOString(),
    },
    201,
    cors,
  );
}
