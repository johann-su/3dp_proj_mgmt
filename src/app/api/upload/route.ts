import { NextRequest, NextResponse } from "next/server";
import { acceptedExtensions, contentTypeForFilename, fileExtension } from "@/lib/file-kind";
import { stageIncoming } from "@/lib/storage";
import { StlError } from "@/lib/stl-to-3mf";
import { getSession } from "@/lib/auth";

export const runtime = "nodejs";

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const filename = req.nextUrl.searchParams.get("filename");
  const kind = req.nextUrl.searchParams.get("kind");
  if (
    !filename ||
    (kind !== "model" && kind !== "image" && kind !== "pdf" && kind !== "video")
  ) {
    return NextResponse.json(
      { error: "filename and kind (model|image|pdf|video) are required" },
      { status: 400 },
    );
  }

  const ext = fileExtension(filename);
  // Stored types plus the ones converted on the way in (an .stl becomes a .3mf in stageIncoming).
  const allowed = acceptedExtensions(kind);
  if (!allowed.includes(ext)) {
    return NextResponse.json(
      { error: `File type ${ext || "(none)"} not allowed. Allowed: ${allowed.join(", ")}` },
      { status: 400 },
    );
  }

  if (!req.body) {
    return NextResponse.json({ error: "Empty request body" }, { status: 400 });
  }

  // Derive the content type from the (validated) extension instead of the request header: /api/files serves images/PDFs inline, so echoing back an uploader-chosen type like text/html would be stored XSS on our origin.
  let staged;
  try {
    staged = await stageIncoming(
      filename,
      req.body,
      contentTypeForFilename(filename),
      Number(req.headers.get("content-length")) || undefined,
    );
  } catch (err) {
    if (!(err instanceof StlError)) throw err;
    return NextResponse.json(
      { error: `${filename}: ${err.message}` },
      { status: err.tooLarge ? 413 : 400 },
    );
  }

  // An .stl comes back as the .3mf it was converted to: `filename` is the stored name.
  return NextResponse.json({ ...staged, kind });
}
