// App icons: the tile picture in Settings → Apps and on the Apps page. Members' browsers never load an icon from the app's site: that would need the app's origin in the CSP's img-src, and would tell its host who browses the catalog. Instead the server fetches it once, when an admin installs or updates the app (./icon-fetch.ts), rasterizes it and stores a small data URL (`apps.icon`), which the CSP allows. Where an icon can come from, best first:
// 1. the manifest's `icon`: a URL relative to the manifest, or a data:image URL, so it works for apps the server can't reach;
// 2. the app's page: `<link rel="icon">`/`apple-touch-icon` (SVG first, then the largest raster), for manual apps and manifests without one.
// If none works, the UI shows a letter tile. Pure, so the parsing is unit-tested.

export const ICON_PIXELS = 256;
export const MAX_ICON_BYTES = 512 * 1024;
export const MAX_PAGE_BYTES = 512 * 1024;

export function isDataImageUrl(value: string): boolean {
  return /^data:image\/[a-z0-9.+-]+[;,]/i.test(value.trim());
}

export function decodeDataUrl(value: string): { type: string; bytes: Uint8Array } | null {
  const m = value.trim().match(/^data:(image\/[a-z0-9.+-]+)((?:;[^,;]+)*?)(;base64)?,([\s\S]*)$/i);
  if (!m) return null;
  try {
    const bytes = m[3] ? Buffer.from(m[4], "base64") : Buffer.from(decodeURIComponent(m[4]), "utf8");
    return bytes.byteLength > MAX_ICON_BYTES ? null : { type: m[1].toLowerCase(), bytes: new Uint8Array(bytes) };
  } catch {
    return null;
  }
}

// An SVG is rendered on the server, so it may not reach for anything outside itself: no external images, stylesheets or fonts, and no scripts. Only in-document references (`#id`) and data:image URLs are allowed.
export function svgIsSelfContained(svg: string): boolean {
  if (/<\s*(script|foreignObject)\b/i.test(svg)) return false;
  if (/@import|url\(\s*['"]?(?!#|data:)/i.test(svg)) return false;
  for (const [, ref] of svg.matchAll(/\b(?:xlink:)?href\s*=\s*["']([^"']*)["']/gi)) {
    const target = ref.trim();
    if (!target.startsWith("#") && !/^data:image\//i.test(target)) return false;
  }
  return true;
}

function attr(tag: string, name: string): string | null {
  const m = tag.match(new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i"));
  return m ? (m[1] ?? m[2] ?? m[3] ?? "") : null;
}

// The icons a page declares, best first, as absolute or data: URLs. SVG scales to any tile; otherwise bigger is better, and `apple-touch-icon` is usually a good 180px PNG. ICO isn't supported by the rasterizer and is skipped.
export function findIconLinks(html: string, pageUrl: string): string[] {
  const links: { href: string; size: number }[] = [];
  for (const [tag] of html.slice(0, MAX_PAGE_BYTES).matchAll(/<link\b[^>]*>/gi)) {
    const rel = (attr(tag, "rel") ?? "").toLowerCase();
    if (!/\b(icon|apple-touch-icon)\b/.test(rel)) continue;
    const href = attr(tag, "href");
    if (!href) continue;
    let resolved: string;
    if (isDataImageUrl(href)) resolved = href;
    else {
      try {
        const u = new URL(href.replace(/&amp;/g, "&"), pageUrl);
        if (u.protocol !== "https:" && u.protocol !== "http:") continue;
        resolved = u.href;
      } catch {
        continue;
      }
    }
    const type = (attr(tag, "type") ?? "").toLowerCase();
    if (/x-icon|vnd\.microsoft\.icon/.test(type) || /^data:image\/(x-icon|vnd\.microsoft)/i.test(resolved) || /\.ico(\?|$)/i.test(resolved)) {
      continue;
    }
    const sizes = (attr(tag, "sizes") ?? "").toLowerCase();
    const svg = sizes === "any" || type.includes("svg") || /^data:image\/svg/i.test(resolved) || /\.svg(\?|$)/i.test(resolved);
    const declared = [...sizes.matchAll(/(\d+)x\d+/g)].map((s) => Number(s[1]));
    const size = svg ? Number.MAX_SAFE_INTEGER : Math.max(0, ...declared, rel.includes("apple") ? 180 : 0);
    links.push({ href: resolved, size });
  }
  return [...new Set(links.sort((a, b) => b.size - a.size).map((l) => l.href))];
}
