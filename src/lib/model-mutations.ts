// The model mutations themselves — create, edit, trash/restore/purge, revert, like — independent of who is asking. The server actions in src/app/models/actions.ts and the public API (src/app/api/v1/) both call these, so validation, the versioning invariants (ensureBaselineVersion first, recordVersion last, S3-delete only what they return — see docs/architecture/versioning.md), duplicate flagging, slicing and page revalidation are the same on every path. Don't add a model write that bypasses them.
//
// Callers authenticate; these functions authorize. `actor` is whoever the change is attributed to: a session's user, or an API key's owner.

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@/db";
import {
  bomItems,
  modelFiles,
  modelLikes,
  models,
  modelTags,
  modelVersions,
  type FileKind,
  type ModelVersionReason,
} from "@/db/schema";
import { canActAsOwner } from "@/lib/roles";
import { otherCategoryId } from "@/lib/categories";
import { linkTags, normalizeTagNames } from "@/lib/tags";
import { sanitizeBomItems, type BomItemInput } from "@/lib/bom";
import { sanitizeModelVideos, type ModelVideo } from "@/lib/video";
import {
  deleteS3Keys,
  ensureBaselineVersion,
  purgeModel,
  recordVersion,
  restoreSnapshot,
} from "@/lib/model-versions";
import {
  allowedExtensions,
  contentTypeForFilename,
  fileExtension,
  sanitizeRename,
  GALLERY_KINDS,
} from "@/lib/file-kind";
import { processPendingSlices, sliceEligible } from "@/lib/slicer";
import { animatedImageKeys } from "@/lib/storage";
import { isContentHash, type DuplicateVia } from "@/lib/duplicate-key";
import {
  existingModelIds,
  findDuplicatesByContentHash,
  recordDuplicateMatches,
  type DuplicateMatch,
} from "@/lib/duplicates";
import {
  canonicalSourceUrl,
  isOnshapeId,
  sourceForUrl,
  supportedSourceNames,
} from "@/lib/sources/registry";

export type Actor = { id: string; role?: string | null };

export type UploadedFile = {
  key: string;
  filename: string;
  size: number;
  contentType: string;
  kind: FileKind;
  // Set on files exported by the Onshape importer; lets sync replace them.
  onshapeElementId?: string;
  // Set on files staged by the URL importer (the create form passes draft files through unchanged). Only honored when the model actually has a sourceUrl to attribute the provenance to.
  imported?: boolean;
  // Upstream identity + last-modified token stamped by the MakerWorld/Printables importers (see src/lib/import/sync-diff.ts); lets the source sync match this file against the platform's current file list. Honored under the same sourceUrl gate as `imported`.
  sourceFileId?: string;
  sourceModifiedAt?: string;
  // SHA-256 of the uploaded/staged bytes, produced server-side by stageStream/stageBuffer and echoed back through the client. Only stored for kind "model", where it powers upload duplicate detection; re-validated as hex, since it travels through the client like every other field here.
  contentHash?: string;
};

export type CreateModelInput = {
  title: string;
  description: string;
  categoryId: string | null;
  tags: string[];
  files: UploadedFile[];
  bom?: BomItemInput[];
  // Gallery videos, each with its slot in the combined image+video order. Re-validated and canonicalized here — see src/lib/video.ts.
  videos?: ModelVideo[];
  sourceUrl?: string | null;
  // Upstream revision token at import time (models.source_revision); only kept when the source defines one and it has that source's format.
  sourceRevision?: string | null;
  // S3 keys within `files` that should NOT be queued for slicing — every new .3mf is queued unless the uploader turns it off in the wizard.
  skipSliceKeys?: string[];
  // Set once the user has answered the duplicate prompt with "save anyway"; the matches are then recorded instead of blocking the save.
  confirmDuplicate?: boolean;
  // Models the URL importer already flagged this import against (carried in the import draft). Recorded alongside any file-hash matches.
  duplicateOfIds?: string[];
};

// Reference to one file in the order chosen in the wizard: either a file that already exists on the model, or an index into `newFiles`. Used per-kind (model files and images each keep their own relative order).
export type FileOrderRef = { existingId: string } | { newIndex: number };

export type UpdateModelInput = {
  modelId: string;
  title: string;
  description: string;
  categoryId: string | null;
  tags: string[];
  newFiles: UploadedFile[];
  removedFileIds: string[];
  // Filenames edited for files that already exist on the model (kept, not removed). Ids outside the kept set are ignored.
  renamedFiles?: { id: string; filename: string }[];
  modelFileOrder?: FileOrderRef[];
  // The gallery order — images and videos interleaved, since they share one carousel and one `position` sequence.
  mediaOrder?: FileOrderRef[];
  bom?: BomItemInput[];
  // See CreateModelInput — the full list, not a delta.
  videos?: ModelVideo[];
  // Kept .3mf files to hand back to the slicer: their estimates and printer info are re-read from scratch. Ids outside the kept set are ignored.
  resliceFileIds?: string[];
  // S3 keys within newFiles that should NOT be queued for slicing — the wizard queues every new .3mf unless the uploader turns it off.
  skipSliceKeys?: string[];
  // See CreateModelInput — a new file matching another model's is flagged the same way on edit.
  confirmDuplicate?: boolean;
};

// Why a mutation didn't happen. `code` is for callers that answer in HTTP (invalid → 400, not_found → 404, forbidden → 403); `error` is safe to show.
export type MutationError = {
  error: string;
  code: "invalid" | "not_found" | "forbidden";
};

// A save that didn't happen is an error or the flag-only duplicate prompt (issue #118): the catalog already holds these models, and re-submitting with `confirmDuplicate` saves anyway.
export type SaveOutcome =
  | { modelId: string }
  | MutationError
  | { duplicates: DuplicateMatch[] };

const invalid = (error: string): MutationError => ({ error, code: "invalid" });
const notFound = (error = "Model not found"): MutationError => ({
  error,
  code: "not_found",
});
const notYours = (): MutationError => ({ error: "Not your model", code: "forbidden" });

// Merges a client-supplied order (kept-file ids interleaved with indices into newFiles) with any files of those kinds the client didn't reference, which are appended at the end. Takes a *set* of kinds so model files and gallery media can each keep their own relative order within the shared, otherwise-flat `position` column — images and videos pass GALLERY_KINDS together, because the carousel interleaves them into one sequence and a video dragged between two photos has to keep that slot.
function resolveFileOrder(
  kinds: readonly FileKind[],
  kept: { id: string; kind: FileKind }[],
  newFiles: UploadedFile[],
  insertedIds: string[],
  orderRefs: FileOrderRef[] | undefined,
): string[] {
  const inGroup = (kind: FileKind | undefined) => !!kind && kinds.includes(kind);
  const keptIds = new Set(kept.filter((f) => inGroup(f.kind)).map((f) => f.id));
  const ordered: string[] = [];
  const seen = new Set<string>();
  const push = (id: string | undefined) => {
    if (id && !seen.has(id)) {
      seen.add(id);
      ordered.push(id);
    }
  };
  for (const ref of orderRefs ?? []) {
    if ("existingId" in ref) {
      if (keptIds.has(ref.existingId)) push(ref.existingId);
    } else if (inGroup(newFiles[ref.newIndex]?.kind)) {
      push(insertedIds[ref.newIndex]);
    }
  }
  for (const id of keptIds) push(id);
  newFiles.forEach((file, i) => {
    if (inGroup(file.kind)) push(insertedIds[i]);
  });
  return ordered;
}

function validateUploads(files: UploadedFile[]): string | null {
  for (const file of files) {
    // Only accept keys minted by our upload route; anything else could point at objects the user doesn't own.
    if (!/^uploads\/[0-9a-f-]{36}\/[a-zA-Z0-9._-]+$/.test(file.key)) {
      return "Invalid file reference";
    }
    if (!allowedExtensions(file.kind).includes(fileExtension(file.filename))) {
      return `File type not allowed: ${file.filename}`;
    }
  }
  return null;
}

// Content hashes of the model files in an upload set. Only kind "model" is hashed for dedup (images and PDFs are legitimately shared between models), and the value is re-validated because it round-trips through the client.
function modelFileHashes(files: UploadedFile[]): string[] {
  return files.flatMap((f) =>
    f.kind === "model" && isContentHash(f.contentHash) ? [f.contentHash] : [],
  );
}

export async function createModelRecord(
  actor: Actor,
  input: CreateModelInput,
): Promise<SaveOutcome> {
  const title = input.title.trim();
  if (!title) return invalid("Title is required");

  const uploads = input.files;
  if (!uploads.some((f) => f.kind === "model")) {
    return invalid("At least one model file (.3mf, .scad or .step) is required");
  }
  const uploadError = validateUploads(uploads);
  if (uploadError) return invalid(uploadError);

  const bomResult = sanitizeBomItems(input.bom ?? []);
  if ("error" in bomResult) return invalid(bomResult.error);
  const bom = bomResult.items;

  const videoResult = sanitizeModelVideos(input.videos ?? []);
  if ("error" in videoResult) return invalid(videoResult.error);

  const sourceUrl = canonicalSourceUrl(input.sourceUrl);
  if (sourceUrl === undefined) {
    return invalid(`Source URL must be a ${supportedSourceNames()} link`);
  }

  // Revision/element metadata only makes sense on models from a source that has it, and only in that source's format — it rides in through the client draft.
  const source = sourceForUrl(sourceUrl);
  const sourceRevision =
    input.sourceRevision && source?.isRevisionToken?.(input.sourceRevision)
      ? input.sourceRevision
      : null;
  const onshapeElementId = (value: string | undefined) =>
    source?.id === "onshape" && isOnshapeId(value) ? value : null;

  const tagNames = normalizeTagNames(input.tags);

  // Duplicate detection, raw-upload half: is one of these model files already in the catalog? Flags, never blocks. /api/import covers the sourceUrl half before it stages anything and hands its matches over as duplicateOfIds — filtered here against real, untrashed models, since those ids ride in through the client draft and a bogus one would fail the FK and take the whole save down with it.
  const sourceMatchIds = await existingModelIds(input.duplicateOfIds ?? []);
  const hashMatches = await findDuplicatesByContentHash(modelFileHashes(uploads));

  // A design imported past the URL prompt usually hash-matches that same model's files as well — asking again here would be the same question twice. Only genuinely new matches get a prompt.
  const answered = new Set(sourceMatchIds);
  const unanswered = hashMatches.filter((m) => !answered.has(m.id));
  if (unanswered.length > 0 && !input.confirmDuplicate) {
    return { duplicates: unanswered };
  }

  // Everything this model was flagged against and saved anyway, for the moderator worklist. Source-URL matches first — recordDuplicateMatches keeps one row per pair, and "same upstream design" is the better explanation to keep when both signals fired.
  const dismissedMatches: { duplicateOfId: string; via: DuplicateVia }[] = [
    ...sourceMatchIds.map((id) => ({
      duplicateOfId: id,
      via: "source_url" as const,
    })),
    ...hashMatches.map((d) => ({ duplicateOfId: d.id, via: "file_hash" as const })),
  ];

  // Sniff image headers up front (outside the transaction) so animated covers can be frozen to a poster frame in browse cards.
  const animatedKeys = await animatedImageKeys(uploads);
  const skipSlice = new Set(input.skipSliceKeys ?? []);

  // No model stays uncategorized — the form preselects a suggestion, but a stale/hand-crafted request still lands in "Other".
  const categoryId = input.categoryId || (await otherCategoryId());

  const modelId = await db.transaction(async (tx) => {
    const [model] = await tx
      .insert(models)
      .values({
        title,
        description: input.description.trim(),
        categoryId,
        userId: actor.id,
        sourceUrl,
        sourceRevision,
        videos: videoResult.videos,
      })
      .returning({ id: models.id });

    let position = 0;
    await tx.insert(modelFiles).values(
      uploads.map((file) => {
        const elementId =
          file.kind === "model" ? onshapeElementId(file.onshapeElementId) : null;
        // Like `imported`, upstream sync ids are only meaningful with a source to sync against; length-capped since they travel through the client draft.
        const sourceString = (value: string | undefined, max: number) =>
          sourceUrl && typeof value === "string" && value.length <= max
            ? value
            : null;
        return {
          modelId: model.id,
          kind: file.kind,
          filename: file.filename,
          s3Key: file.key,
          size: file.size,
          // Never store the client-claimed type; derive from the validated extension (an inline-served text/html "image" would be stored XSS).
          contentType: contentTypeForFilename(file.filename),
          animated: animatedKeys.has(file.key),
          position: position++,
          onshapeElementId: elementId,
          imported: (!!sourceUrl && file.imported === true) || elementId !== null,
          sourceFileId: sourceString(file.sourceFileId, 300),
          sourceModifiedAt: sourceString(file.sourceModifiedAt, 64),
          contentHash:
            file.kind === "model" && isContentHash(file.contentHash)
              ? file.contentHash
              : null,
          sliceStatus:
            sliceEligible(file.kind, file.filename) && !skipSlice.has(file.key)
              ? ("pending" as const)
              : null,
        };
      }),
    );

    if (bom.length > 0) {
      await tx.insert(bomItems).values(
        bom.map((item, i) => ({
          modelId: model.id,
          name: item.name,
          quantity: item.quantity,
          link: item.link,
          imageUrl: item.imageUrl,
          section: item.section,
          position: i,
        })),
      );
    }

    await linkTags(tx, model.id, tagNames);

    await recordDuplicateMatches(tx, model.id, dismissedMatches);

    // Version 1 — the append-only edit history starts at creation (issue #55).
    await recordVersion(tx, model.id, actor.id, "create");

    return model.id;
  });

  // Estimate print time & filament use once the response is sent.
  after(() => processPendingSlices(modelId));

  revalidatePath("/");
  return { modelId };
}

// `reason` labels the version in the model's History: "edit" for the editor and the API, "app" when an app saved a file through saveFileToModel.
export async function updateModelRecord(
  actor: Actor,
  input: UpdateModelInput,
  reason: ModelVersionReason = "edit",
): Promise<SaveOutcome> {
  const title = input.title.trim();
  if (!title) return invalid("Title is required");

  const uploadError = validateUploads(input.newFiles);
  if (uploadError) return invalid(uploadError);

  const bomResult = sanitizeBomItems(input.bom ?? []);
  if ("error" in bomResult) return invalid(bomResult.error);
  const bom = bomResult.items;

  const videoResult = sanitizeModelVideos(input.videos ?? []);
  if ("error" in videoResult) return invalid(videoResult.error);

  const tagNames = normalizeTagNames(input.tags);

  const model = await db.query.models.findFirst({
    where: eq(models.id, input.modelId),
    with: { files: true },
  });
  if (!model || model.deletedAt) return notFound();
  // Editing is open to any signed-in user (collaborative library for a trusted self-hosted group) — only deletion stays owner-only. See trashModel.

  const removedIds = new Set(input.removedFileIds);
  // Removing a parametric .scad also removes the .3mf variants generated from it. The DB FK cascade would drop the rows anyway, but the ids must be in the removed set so the S3 cleanup below deletes their objects too.
  for (const f of model.files) {
    if (f.generatedFromId !== null && removedIds.has(f.generatedFromId)) {
      removedIds.add(f.id);
    }
  }
  const removed = model.files.filter((f) => removedIds.has(f.id));
  const kept = model.files.filter((f) => !removedIds.has(f.id));
  const keptById = new Map(kept.map((f) => [f.id, f]));
  const renameById = new Map((input.renamedFiles ?? []).map((f) => [f.id, f.filename]));
  const hasModelFile =
    kept.some((f) => f.kind === "model") ||
    input.newFiles.some((f) => f.kind === "model");
  if (!hasModelFile) {
    return invalid("At least one model file (.3mf, .scad or .step) is required");
  }

  // A file added here may already live on a *different* model — same prompt as createModelRecord, scoped to exclude this one (re-adding a file the model already has is the user's business, not a cross-model duplicate).
  const duplicates = await findDuplicatesByContentHash(
    modelFileHashes(input.newFiles),
    { excludeModelId: model.id },
  );
  if (duplicates.length > 0 && !input.confirmDuplicate) {
    return { duplicates };
  }

  // Sniff new image headers up front (outside the transaction) so animated covers are frozen to a poster frame in browse cards.
  const animatedKeys = await animatedImageKeys(input.newFiles);
  const skipSlice = new Set(input.skipSliceKeys ?? []);

  // Same fallback as createModelRecord: clearing the category means "Other".
  const categoryId = input.categoryId || (await otherCategoryId());

  const s3KeysToDelete = await db.transaction(async (tx) => {
    // Models that predate versioning get their pre-edit state recorded as version 1 first, so this edit stays revertable (issue #55).
    await ensureBaselineVersion(tx, model.id, model.userId);

    await tx
      .update(models)
      .set({
        title,
        description: input.description.trim(),
        categoryId,
        videos: videoResult.videos,
        updatedAt: new Date(),
      })
      .where(eq(models.id, model.id));

    if (removed.length > 0) {
      await tx.delete(modelFiles).where(
        inArray(
          modelFiles.id,
          removed.map((f) => f.id),
        ),
      );
    }

    // Insert new files; the temporary position doubles as the index into input.newFiles so returned ids can be mapped back regardless of the order RETURNING yields them in.
    const insertedIds: string[] = [];
    if (input.newFiles.length > 0) {
      const inserted = await tx
        .insert(modelFiles)
        .values(
          input.newFiles.map((file, i) => ({
            modelId: model.id,
            kind: file.kind,
            filename: file.filename,
            s3Key: file.key,
            size: file.size,
            contentType: contentTypeForFilename(file.filename),
            animated: animatedKeys.has(file.key),
            position: i,
            contentHash:
              file.kind === "model" && isContentHash(file.contentHash)
                ? file.contentHash
                : null,
            sliceStatus:
              sliceEligible(file.kind, file.filename) && !skipSlice.has(file.key)
                ? ("pending" as const)
                : null,
          })),
        )
        .returning({ id: modelFiles.id, position: modelFiles.position });
      for (const row of inserted) insertedIds[row.position] = row.id;
    }

    // Recompute positions: model files and gallery media each follow the order chosen in the wizard (resolveFileOrder appends anything the client didn't reference); PDFs just keep kept-then-new, since there's no reorder UI for them.
    const orderedModelIds = resolveFileOrder(
      ["model"],
      kept,
      input.newFiles,
      insertedIds,
      input.modelFileOrder,
    );
    // Images and videos resolve as one group: `mediaOrder` interleaves them, and the first entry is the model's cover whichever kind it is.
    const orderedMediaIds = resolveFileOrder(
      GALLERY_KINDS,
      kept,
      input.newFiles,
      insertedIds,
      input.mediaOrder,
    );
    const orderedIds = [
      ...orderedModelIds,
      ...kept.filter((f) => f.kind === "pdf").map((f) => f.id),
      ...input.newFiles
        .map((file, i) => (file.kind === "pdf" ? insertedIds[i] : null))
        .filter((id): id is string => id !== null),
      ...orderedMediaIds,
    ];
    for (const [position, id] of orderedIds.entries()) {
      // Only kept (pre-existing) files can be renamed; newly inserted ones already carry their desired filename from the upload step.
      const keptFile = keptById.get(id);
      const proposedName = keptFile && renameById.get(id);
      const filename = proposedName && sanitizeRename(keptFile.filename, proposedName);
      await tx
        .update(modelFiles)
        .set(filename ? { position, filename } : { position })
        .where(and(eq(modelFiles.id, id), eq(modelFiles.modelId, model.id)));
    }

    await tx.delete(bomItems).where(eq(bomItems.modelId, model.id));
    if (bom.length > 0) {
      await tx.insert(bomItems).values(
        bom.map((item, i) => ({
          modelId: model.id,
          name: item.name,
          quantity: item.quantity,
          link: item.link,
          imageUrl: item.imageUrl,
          section: item.section,
          position: i,
        })),
      );
    }

    await tx.delete(modelTags).where(eq(modelTags.modelId, model.id));
    await linkTags(tx, model.id, tagNames);

    await recordDuplicateMatches(
      tx,
      model.id,
      duplicates.map((d) => ({ duplicateOfId: d.id, via: "file_hash" })),
    );

    // Snapshot the post-edit state. Removed files keep their S3 objects — earlier versions still reference the keys, so they stay revertable. Only generated variants (never referenced by snapshots) lose their bytes when their .scad source is removed, plus whatever version pruning orphaned.
    const pruned = await recordVersion(tx, model.id, actor.id, reason);
    const variantKeys = removed
      .filter((f) => f.generatedFromId !== null)
      .map((f) => f.s3Key);
    return [...variantKeys, ...pruned];
  });

  await deleteS3Keys(s3KeysToDelete);

  // Files the editor put back in the slice queue: "pending" is all it takes — the pass below (and any later model-page view) picks them up and rewrites the estimates and printer_info. Deliberately outside the transaction, so re-slicing on its own doesn't record a version: the snapshot covers sliceStatus, and the slicer's own writes land outside versioning too.
  // The old estimates stay visible until the new ones replace them.
  const resliceIds = (input.resliceFileIds ?? []).filter((id) => {
    const file = keptById.get(id);
    return file !== undefined && sliceEligible(file.kind, file.filename);
  });
  if (resliceIds.length > 0) {
    await db
      .update(modelFiles)
      .set({ sliceStatus: "pending", sliceError: null })
      .where(
        and(eq(modelFiles.modelId, model.id), inArray(modelFiles.id, resliceIds)),
      );
  }

  // Estimate print time & filament use once the response is sent.
  after(() => processPendingSlices(model.id));

  revalidatePath("/");
  revalidatePath(`/models/${model.id}`);
  return { modelId: model.id };
}

// Creates a model from one file: the write behind an app's first save from the Apps page (mode=new on POST /api/apps/return/<grant>). It is an ordinary create through createModelRecord, so the model is versioned from its first save, sliced, revalidated and duplicate-flagged exactly like an upload in the wizard. It lands in "Other" with no tags; the member fills in the rest in the catalog. The actor owns the model.
export async function createModelFromFile(
  actor: Actor,
  input: { title: string; description: string; file: UploadedFile },
): Promise<{ modelId: string; fileId: string } | MutationError> {
  if (input.file.kind !== "model") return invalid("A new model needs a model file");
  const outcome = await createModelRecord(actor, {
    title: input.title,
    description: input.description,
    categoryId: null,
    tags: [],
    files: [input.file],
    // Nobody is there to answer the duplicate prompt: as with an import, a match is recorded for the moderators' worklist instead of blocking the save.
    confirmDuplicate: true,
  });
  if ("error" in outcome) return outcome;
  if ("duplicates" in outcome) return invalid("The file matches another model");

  const [saved] = await db
    .select({ id: modelFiles.id })
    .from(modelFiles)
    .where(and(eq(modelFiles.modelId, outcome.modelId), eq(modelFiles.s3Key, input.file.key)))
    .limit(1);
  if (!saved) return notFound("The saved file is missing");
  return { modelId: outcome.modelId, fileId: saved.id };
}

export type SaveFileInput = {
  modelId: string;
  // A staged upload (stageStream), like the editor's new files.
  file: UploadedFile;
  // Swap this file out: the new file takes its slot in the file list and the old one leaves the live list, staying revertable from the History like any removed file. It must be a model file of this model, and not a generated variant (those are excluded from snapshots, so replacing one would lose it for good).
  replaceFileId?: string | null;
};

// Saves one file onto an existing model as a new version: the write behind an app's save-back (POST /api/apps/return/<grant>). It is an ordinary edit, run through updateModelRecord with every other field passed through as it is, so versioning, slicing, duplicate flagging and revalidation behave exactly as in the editor. Only the History label differs. Open to any signed-in user like any edit; the caller decides who the actor is (the member who launched the app).
// Replacing a .scad drops the variants generated from it, as removing it in the editor does.
export async function saveFileToModel(
  actor: Actor,
  input: SaveFileInput,
  reason: ModelVersionReason = "app",
): Promise<{ modelId: string; fileId: string } | MutationError> {
  const model = await db.query.models.findFirst({
    where: eq(models.id, input.modelId),
    with: {
      files: true,
      modelTags: { with: { tag: { columns: { name: true } } } },
      bomItems: { orderBy: (b, { asc }) => asc(b.position) },
    },
  });
  if (!model || model.deletedAt) return notFound();

  let modelFileOrder: FileOrderRef[] | undefined;
  if (input.replaceFileId) {
    const target = model.files.find((f) => f.id === input.replaceFileId);
    if (!target || target.kind !== "model" || target.generatedFromId !== null) {
      return notFound("The file to replace is no longer on this model");
    }
    if (input.file.kind !== "model") {
      return invalid("Only a model file can replace a model file");
    }
    modelFileOrder = model.files
      .filter((f) => f.kind === "model")
      .sort((a, b) => a.position - b.position)
      .map((f) => (f.id === target.id ? { newIndex: 0 } : { existingId: f.id }));
  }

  const outcome = await updateModelRecord(
    actor,
    {
      modelId: model.id,
      title: model.title,
      description: model.description,
      categoryId: model.categoryId,
      tags: model.modelTags.map((mt) => mt.tag.name),
      bom: model.bomItems.map((item) => ({
        name: item.name,
        quantity: item.quantity,
        link: item.link,
        imageUrl: item.imageUrl,
        section: item.section,
      })),
      videos: model.videos,
      newFiles: [input.file],
      removedFileIds: input.replaceFileId ? [input.replaceFileId] : [],
      modelFileOrder,
      // Nobody is there to answer the duplicate prompt, so, as with an import, a match is recorded for the moderators' worklist instead of blocking the save.
      confirmDuplicate: true,
    },
    reason,
  );
  if ("error" in outcome) return outcome;
  if ("duplicates" in outcome) return invalid("The file matches another model");

  // The staged key is a fresh UUID path, so it names exactly the row just inserted.
  const [saved] = await db
    .select({ id: modelFiles.id })
    .from(modelFiles)
    .where(and(eq(modelFiles.modelId, model.id), eq(modelFiles.s3Key, input.file.key)))
    .limit(1);
  if (!saved) return notFound("The saved file is missing");
  return { modelId: model.id, fileId: saved.id };
}

// Moves the model to the trash (soft delete). Nothing is destroyed: the rows, version history and S3 objects stay, the model just disappears from every listing. The owner can restore it from /models/trash for TRASH_RETENTION_DAYS; after that the lazy sweep purges it for real.
export async function trashModel(
  actor: Actor,
  modelId: string,
): Promise<{ ok: true } | MutationError> {
  const model = await db.query.models.findFirst({
    where: eq(models.id, modelId),
    columns: { userId: true, deletedAt: true },
  });
  if (!model || model.deletedAt) return notFound();
  // Deletion stays owner-gated even though editing is open to everyone — trashing removes the model from the shared library, unlike an edit. Moderators/admins pass as owner-equivalent (issue #54).
  if (!canActAsOwner(actor, model.userId)) return notYours();

  await db
    .update(models)
    .set({ deletedAt: new Date() })
    .where(eq(models.id, modelId));

  revalidatePath("/");
  revalidatePath(`/models/${modelId}`);
  return { ok: true };
}

// Takes a model back out of the trash — deletion is just deleted_at, so restoring is clearing it. Gated like the deletion it undoes: the owner, or a moderator/admin.
export async function restoreTrashedModel(
  actor: Actor,
  modelId: string,
): Promise<{ ok: true } | MutationError> {
  const model = await db.query.models.findFirst({
    where: eq(models.id, modelId),
    columns: { userId: true, deletedAt: true },
  });
  if (!model || !model.deletedAt) return notFound("Model not found in trash");
  if (!canActAsOwner(actor, model.userId)) return notYours();

  await db
    .update(models)
    .set({ deletedAt: null })
    .where(eq(models.id, modelId));

  revalidatePath("/");
  revalidatePath(`/models/${modelId}`);
  return { ok: true };
}

// The old hard delete, opt-in from the trash page only: removes the rows, the version history and every S3 object any of them reference.
export async function purgeTrashedModel(
  actor: Actor,
  modelId: string,
): Promise<{ ok: true } | MutationError> {
  const model = await db.query.models.findFirst({
    where: eq(models.id, modelId),
    columns: { userId: true, deletedAt: true },
  });
  // Only trashed models can be purged — the trash is the single doorway to destroying data.
  if (!model || !model.deletedAt) return notFound("Model not found in trash");
  if (!canActAsOwner(actor, model.userId)) return notYours();

  await purgeModel(modelId);

  revalidatePath("/");
  return { ok: true };
}

// Restores the state a version snapshot recorded — fields, tags, BOM and files (previously removed files come back; their bytes never left S3).
// Open to any signed-in user like editing itself, and append-only: the revert writes a new version instead of rewriting history, so reverting a revert always works.
export async function revertModelToVersion(
  actor: Actor,
  modelId: string,
  versionId: number,
): Promise<{ ok: true } | MutationError> {
  const model = await db.query.models.findFirst({
    where: eq(models.id, modelId),
    columns: { id: true, deletedAt: true },
  });
  if (!model || model.deletedAt) return notFound();

  const version = await db.query.modelVersions.findFirst({
    where: and(eq(modelVersions.id, versionId), eq(modelVersions.modelId, modelId)),
  });
  if (!version) return notFound("Version not found");

  // Same fallback as create/update: a null category means "Other".
  const fallbackCategoryId = await otherCategoryId();

  const s3KeysToDelete = await db.transaction(async (tx) => {
    const variantKeys = await restoreSnapshot(
      tx,
      modelId,
      version.snapshot,
      fallbackCategoryId,
    );
    const pruned = await recordVersion(tx, modelId, actor.id, "revert");
    return [...variantKeys, ...pruned];
  });

  await deleteS3Keys(s3KeysToDelete);

  // Re-inserted files may carry a pending slice status from their snapshot.
  after(() => processPendingSlices(modelId));

  revalidatePath("/");
  revalidatePath(`/models/${modelId}`);
  return { ok: true };
}

// Like/unlike a model for the actor. A like is per-user metadata, not a model mutation, so it deliberately skips the versioning machinery — no snapshot, no S3 bookkeeping. Anyone may like any (non-trashed) model; the liked list lives at /models/liked.
export async function setModelLike(
  actor: Actor,
  modelId: string,
  liked: boolean,
): Promise<{ ok: true } | MutationError> {
  const model = await db.query.models.findFirst({
    where: eq(models.id, modelId),
    columns: { id: true, deletedAt: true },
  });
  if (!model || model.deletedAt) return notFound();

  if (liked) {
    await db
      .insert(modelLikes)
      .values({ userId: actor.id, modelId })
      .onConflictDoNothing();
  } else {
    await db
      .delete(modelLikes)
      .where(and(eq(modelLikes.userId, actor.id), eq(modelLikes.modelId, modelId)));
  }

  revalidatePath(`/models/${modelId}`);
  revalidatePath("/models/liked");
  return { ok: true };
}
