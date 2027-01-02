// Which file of a model an app reopens, from the member's Apps page for that app (src/app/apps/[id]). An app's save goes into a model file (app_models.file_id remembers the last one it saved to that model), so that file is what the app made and should get back. It can be gone: replaced or removed in the catalog since, which nulls the reference. Then the model's first file the app opens stands in (gallery order: model files have no timestamps). A model that holds nothing the app opens has nothing to reopen.

import { appOpensFile } from "./template";

export type ReopenCandidate = { id: string; filename: string; kind: string; position: number };

export function fileToReopen(
  files: readonly ReopenCandidate[],
  savedFileId: string | null,
  extensions: readonly string[],
): string | null {
  const openable = files
    .filter((f) => f.kind === "model" && appOpensFile(extensions, f.filename))
    .sort((a, b) => a.position - b.position);
  return (openable.find((f) => f.id === savedFileId) ?? openable[0])?.id ?? null;
}
