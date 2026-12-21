// Apps are external web tools an admin registers (Settings → Apps) so members can open a model file in them and, optionally, save the result back onto the model. The integration is a URL and nothing else: we never load an app's code, which is what lets AGPL/GPL tools (ScanRuler, OpenSCAD-based editors) sit next to this MIT codebase. See docs/architecture/apps.md.
//
// An app is described by a URL template whose `{placeholders}` are filled in per launch. This module holds the template rules and the file-type matching. It is pure (no I/O), so the settings form, the launch action and the CORS check share one definition, and the rules are unit-tested.

import { fileExtension, MODEL_EXTENSIONS } from "@/lib/file-kind";

// Every value is URL-encoded when substituted, so a placeholder can sit anywhere in the query or fragment.
export const APP_PLACEHOLDERS = {
  fileUrl:
    "Cookie-less URL of the file, valid for 10 minutes. Its last path segment is the filename",
  fileName: "The file's name, e.g. bracket.3mf",
  fileId: "The file's id",
  modelId: "The model's id",
  modelTitle: "The model's title",
  modelUrl: "The model's page in this catalog (sign-in required)",
  returnUrl:
    "Where the app may POST a file to save it onto the model. Including it is what enables save-back",
} as const;

export type AppPlaceholder = keyof typeof APP_PLACEHOLDERS;

const PLACEHOLDER_RE = /\{([A-Za-z]+)\}/g;
const MAX_TEMPLATE_LENGTH = 2048;

function isPlaceholder(name: string): name is AppPlaceholder {
  return Object.hasOwn(APP_PLACEHOLDERS, name);
}

function fill(template: string, value: string): string {
  return template.replace(PLACEHOLDER_RE, () => value);
}

export type TemplateCheck =
  | { ok: true; template: string; origin: string; savesBack: boolean }
  | { ok: false; error: string };

// Validates an admin-entered template and derives what the rest of the feature keys off:
// - `origin`: the app's web origin. The tokened file route grants CORS to it (the app fetches `{fileUrl}` from its own page), and a launch URL that expands to any other origin is refused. Placeholders therefore must not touch the scheme, host or port, which is checked by expanding the template two different ways and comparing the origins.
// - `savesBack`: whether the template hands out `{returnUrl}`. Derived rather than stored as a separate switch, so the setting and the template can't disagree.
export function checkUrlTemplate(raw: string): TemplateCheck {
  const template = raw.trim();
  if (!template) return { ok: false, error: "Enter the app's URL" };
  if (template.length > MAX_TEMPLATE_LENGTH) {
    return { ok: false, error: `The URL is longer than ${MAX_TEMPLATE_LENGTH} characters` };
  }

  const names = [...template.matchAll(PLACEHOLDER_RE)].map((m) => m[1]);
  const unknown = names.find((name) => !isPlaceholder(name));
  if (unknown) {
    return {
      ok: false,
      error: `Unknown placeholder {${unknown}} — use ${Object.keys(APP_PLACEHOLDERS)
        .map((p) => `{${p}}`)
        .join(", ")}`,
    };
  }
  if (!names.includes("fileUrl") && !names.includes("returnUrl")) {
    return {
      ok: false,
      error: "The URL must contain {fileUrl} (to open the file) or {returnUrl} (to save into the model)",
    };
  }

  let a: URL;
  let b: URL;
  try {
    a = new URL(fill(template, "a"));
    b = new URL(fill(template, "b"));
  } catch {
    return { ok: false, error: "That isn't a valid URL" };
  }
  if (a.protocol !== "https:" && a.protocol !== "http:") {
    return { ok: false, error: "The URL must start with https:// or http://" };
  }
  if (a.origin !== b.origin) {
    return {
      ok: false,
      error: "Placeholders can only go in the path, query or fragment, not in the host",
    };
  }
  if (a.username || a.password) {
    return { ok: false, error: "The URL must not contain a username or password" };
  }

  return { ok: true, template, origin: a.origin, savesBack: names.includes("returnUrl") };
}

// Fills a template that passed checkUrlTemplate. A single pass, so a substituted value (a model title containing "{returnUrl}", say) is never expanded again; missing values become empty strings.
export function expandUrlTemplate(
  template: string,
  values: Partial<Record<AppPlaceholder, string>>,
): string {
  return template.replace(PLACEHOLDER_RE, (match, name: string) =>
    isPlaceholder(name) ? encodeURIComponent(values[name] ?? "") : match,
  );
}

// The file types an app opens, from the admin's free-form list (".3mf, step STP"). Only model files are offered (images, PDFs and videos have no "open in" menu), so every entry must be a model extension.
export function parseExtensionList(
  raw: string,
): { ok: true; extensions: string[] } | { ok: false; error: string } {
  const entries = raw
    .split(/[\s,;]+/)
    .map((e) => e.trim().toLowerCase())
    .filter(Boolean)
    .map((e) => (e.startsWith(".") ? e : `.${e}`));
  if (entries.length === 0) {
    return { ok: false, error: "List at least one file type the app opens" };
  }
  const unsupported = entries.find((e) => !MODEL_EXTENSIONS.includes(e));
  if (unsupported) {
    return {
      ok: false,
      error: `${unsupported} isn't a model file type here — use ${MODEL_EXTENSIONS.join(", ")}`,
    };
  }
  return { ok: true, extensions: [...new Set(entries)] };
}

// What a model page needs to offer an app in a file's menu. The template stays on the server: the link is built by the launch action, which also mints the tokens.
export type AppLaunchOption = { id: string; name: string; extensions: string[] };

export function appOpensFile(extensions: readonly string[], filename: string): boolean {
  return extensions.includes(fileExtension(filename));
}

// Ready-made entries for the settings form. They fill the form only: an admin still reviews and saves them, because registering an app sends it the catalog's files.
export const APP_PRESETS = [
  {
    // https://github.com/CNCKitchen/scanruler (AGPL-3.0): measure scans, repair meshes, reverse engineer to STEP, all in the browser. It fetches `?open=` with mode "cors" and names the file after the URL's last path segment. It exports by browser download only, so results come back as ordinary uploads, with no save-back.
    name: "ScanRuler",
    urlTemplate: "https://scanruler.com/?open={fileUrl}",
    extensions: [".3mf", ".step", ".stp"],
  },
] as const;
