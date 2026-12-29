// What an app's save-back request asks for: `POST {returnUrl}?filename=<name>[&mode=new|add|replace][&title=<title>]` with the file's bytes as the body (the same shape as the browser's /api/upload). Pure, so the rules the route enforces are unit-tested.

import type { FileKind } from "@/db/schema";
import {
  ACCEPTED_MODEL_EXTENSIONS,
  IMAGE_EXTENSIONS,
  incomingKindForFilename,
  PDF_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from "@/lib/file-kind";

// "new" creates a model holding the file (at most once per launch). "add" puts the file next to the others. "replace" swaps out the file the app was opened with (or last saved), in its slot, as a new version of the model, with the old bytes kept in the history like any edit's.
export type ReturnMode = "new" | "add" | "replace";
export const RETURN_MODES: readonly ReturnMode[] = ["new", "add", "replace"];

export type ReturnRequest = {
  filename: string;
  kind: FileKind;
  mode: ReturnMode;
  // The new model's title (mode=new); the filename without its extension when absent.
  title: string | null;
};

export const MAX_TITLE_LENGTH = 200;

// The save-back contract's version, sent in every response of /api/apps/return. Within 1, changes are additive only (new optional parameters, new response fields; apps ignore fields they don't know). A breaking change becomes 2, served next to 1 for a while. Docs: docs/integrations/apps.mdx.
export const APPS_CONTRACT_VERSION = 1;

// What an app may send. An .stl is accepted and stored as the .3mf it is converted to (stageIncoming), so apps that only export STL can save back.
const ALL_EXTENSIONS = [
  ...ACCEPTED_MODEL_EXTENSIONS,
  ...IMAGE_EXTENSIONS,
  ...PDF_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
];

// The name the file is saved under (an .stl's is then swapped for .3mf). Apps send whatever their user typed, so path segments are dropped (only the last one is kept), control characters are removed and the length is capped. The extension alone decides the file kind, as everywhere else (incomingKindForFilename).
export function returnFilename(raw: string | null): string | null {
  if (!raw) return null;
  const last = raw.split(/[\\/]/).pop() ?? "";
  const name = last.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(-255);
  if (!name || name === "." || name === "..") return null;
  return name;
}

export function parseReturnRequest(
  params: URLSearchParams,
): { ok: true; request: ReturnRequest } | { ok: false; error: string } {
  const filename = returnFilename(params.get("filename"));
  if (!filename) {
    return { ok: false, error: "Pass the file's name as ?filename=, e.g. ?filename=part.3mf" };
  }
  const kind = incomingKindForFilename(filename);
  if (!kind) {
    return {
      ok: false,
      error: `File type not allowed: ${filename}. Allowed: ${ALL_EXTENSIONS.join(", ")}`,
    };
  }

  const mode = (params.get("mode") ?? "add") as ReturnMode;
  if (!RETURN_MODES.includes(mode)) {
    return { ok: false, error: "mode must be new, add or replace" };
  }
  // Only a model file has a slot an app's result can take over, and a model needs at least one model file. An image or PDF is added next to the others.
  if (mode !== "add" && kind !== "model") {
    return {
      ok: false,
      error: `mode=${mode} needs a model file (${ACCEPTED_MODEL_EXTENSIONS.join(", ")}); add images and PDFs with mode=add`,
    };
  }

  const rawTitle = params.get("title");
  const title = rawTitle
    ? rawTitle.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim().slice(0, MAX_TITLE_LENGTH) || null
    : null;
  return { ok: true, request: { filename, kind, mode, title } };
}
