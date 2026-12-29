// Fetches and rasterizes an app's icon on the server (the sources and rules are in ./icon.ts). Best effort, from admin actions: when nothing works the app keeps a letter tile, and installing never fails over an icon.

import { boundedFetch } from "./bounded-fetch";
import { decodeDataUrl, findIconLinks, ICON_PIXELS, isDataImageUrl, MAX_ICON_BYTES, MAX_PAGE_BYTES, svgIsSelfContained } from "./icon";
import { reportError } from "@/lib/telemetry";

const ICON_TIMEOUT_MS = 5_000;

async function bytesFor(source: string): Promise<{ type: string; bytes: Uint8Array } | null> {
  if (isDataImageUrl(source)) return decodeDataUrl(source);
  const got = await boundedFetch(source, { maxBytes: MAX_ICON_BYTES, accept: "image/*", timeoutMs: ICON_TIMEOUT_MS });
  if (got === "missing" || got === "page" || "error" in got) return null;
  return { type: got.contentType.toLowerCase(), bytes: got.bytes };
}

// A square WebP data URL, or null when the bytes aren't a usable image.
async function rasterize(icon: { type: string; bytes: Uint8Array }): Promise<string | null> {
  const isSvg = icon.type.includes("svg") || /^\s*(<\?xml[^>]*>\s*)?<svg\b/i.test(Buffer.from(icon.bytes.slice(0, 256)).toString("utf8"));
  if (isSvg && !svgIsSelfContained(Buffer.from(icon.bytes).toString("utf8"))) return null;
  try {
    const { default: sharp } = await import("sharp");
    const out = await sharp(Buffer.from(icon.bytes), { density: isSvg ? 384 : undefined, limitInputPixels: 4096 * 4096 })
      .resize(ICON_PIXELS, ICON_PIXELS, { fit: "contain", background: { r: 0, g: 0, b: 0, alpha: 0 } })
      .webp({ quality: 90 })
      .toBuffer();
    return `data:image/webp;base64,${out.toString("base64")}`;
  } catch {
    return null;
  }
}

// The icon to store for an app: the manifest's, else the best one its pages declare. `pages` are the app's start page or site root.
export async function fetchAppIcon(sources: { manifestIcon: string | null; pages: string[] }): Promise<string | null> {
  try {
    const candidates: string[] = sources.manifestIcon ? [sources.manifestIcon] : [];
    for (const candidate of candidates) {
      const icon = await bytesFor(candidate);
      const raster = icon && (await rasterize(icon));
      if (raster) return raster;
    }
    for (const page of [...new Set(sources.pages)]) {
      const got = await boundedFetch(page, { maxBytes: MAX_PAGE_BYTES, accept: "text/html", allowHtml: true, timeoutMs: ICON_TIMEOUT_MS });
      if (got === "missing" || got === "page" || "error" in got) continue;
      for (const link of findIconLinks(Buffer.from(got.bytes).toString("utf8"), got.url).slice(0, 4)) {
        const icon = await bytesFor(link);
        const raster = icon && (await rasterize(icon));
        if (raster) return raster;
      }
    }
  } catch (err) {
    reportError("Fetching an app icon failed", err);
  }
  return null;
}
