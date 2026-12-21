// What an app's save-back request asks for: `POST {returnUrl}?filename=<name>[&mode=add|replace]` with the file's bytes as the body (the same shape as the browser's /api/upload). Pure, so the rules the route enforces are unit-tested.

import type { FileKind } from "@/db/schema";
import {
  fileKindForFilename,
  IMAGE_EXTENSIONS,
  MODEL_EXTENSIONS,
  PDF_EXTENSIONS,
  VIDEO_EXTENSIONS,
} from "@/lib/file-kind";

// "add" puts the file next to the others. "replace" swaps out the file the app was opened with, in its slot, as a new version of the model, with the old bytes kept in the history like any edit's.
export type ReturnMode = "add" | "replace";

export type ReturnRequest = { filename: string; kind: FileKind; mode: ReturnMode };

const ALL_EXTENSIONS = [
  ...MODEL_EXTENSIONS,
  ...IMAGE_EXTENSIONS,
  ...PDF_EXTENSIONS,
  ...VIDEO_EXTENSIONS,
];

// The name the file is stored under. Apps send whatever their user typed, so path segments are dropped (only the last one is kept), control characters are removed and the length is capped. The extension alone decides the file kind, as everywhere else (fileKindForFilename).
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
  const kind = fileKindForFilename(filename);
  if (!kind) {
    return {
      ok: false,
      error: `File type not allowed: ${filename}. Allowed: ${ALL_EXTENSIONS.join(", ")}`,
    };
  }

  const mode = params.get("mode") ?? "add";
  if (mode !== "add" && mode !== "replace") {
    return { ok: false, error: "mode must be add or replace" };
  }
  // Only a model file has a slot an app's result can take over. An image or PDF is added next to the others.
  if (mode === "replace" && kind !== "model") {
    return {
      ok: false,
      error: `Only model files (${MODEL_EXTENSIONS.join(", ")}) can replace the opened file; use mode=add`,
    };
  }
  return { ok: true, request: { filename, kind, mode } };
}
