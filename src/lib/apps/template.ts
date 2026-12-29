// Apps are external web tools an admin registers (Settings → Apps). Members start them from the Apps page or open a model file in them, and an app that supports it saves its result back: as a new model, or onto the model it was opened from. The integration is a URL and nothing else: we never load an app's code, which is what lets AGPL/GPL tools (ScanRuler, OpenSCAD-based editors) sit next to this MIT codebase. See docs/architecture/apps.md.
//
// An app has up to two URL templates whose `{placeholders}` are filled in per launch:
// - the **start URL**, behind the Apps page's Open button. There is no file, so `{returnUrl}` is its only placeholder, and with it the app's first save creates a model.
// - the **open URL**, behind "Open in <app>" on a model file. It must take `{fileUrl}`.
// This module holds those rules and the file-type matching. It is pure (no I/O), so the settings form, the save action, the launch actions and the save-back route share one definition, and the rules are unit-tested.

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
    "Where the app may POST files to save them into the catalog. Including it is what enables saving",
} as const;

export type AppPlaceholder = keyof typeof APP_PLACEHOLDERS;

// Started from the Apps page, there is no file or model to describe.
const START_PLACEHOLDERS: readonly AppPlaceholder[] = ["returnUrl"];
const OPEN_PLACEHOLDERS = Object.keys(APP_PLACEHOLDERS) as AppPlaceholder[];

const PLACEHOLDER_RE = /\{([A-Za-z]+)\}/g;
const MAX_TEMPLATE_LENGTH = 2048;
export const MAX_DESCRIPTION_LENGTH = 280;

function isPlaceholder(name: string): name is AppPlaceholder {
  return Object.hasOwn(APP_PLACEHOLDERS, name);
}

function fill(template: string, value: string): string {
  return template.replace(PLACEHOLDER_RE, () => value);
}

const list = (names: readonly string[]) => names.map((p) => `{${p}}`).join(", ");

export type TemplateCheck =
  | { ok: true; template: string; origin: string; savesBack: boolean }
  | { ok: false; error: string };

// Validates one admin-entered template and derives what the rest of the feature keys off:
// - `origin`: the app's web origin. The tokened file route and the save-back route grant CORS to it (the app calls them from its own page), and a launch URL that expands to any other origin is refused. Placeholders therefore must not touch the scheme, host or port, which is checked by expanding the template two different ways and comparing the origins.
// - `savesBack`: whether the template hands out `{returnUrl}`. Derived rather than stored as a separate switch, so the setting and the template can't disagree.
function checkTemplate(
  raw: string,
  allowed: readonly AppPlaceholder[],
  requires: AppPlaceholder | null,
): TemplateCheck {
  const template = raw.trim();
  if (!template) return { ok: false, error: "Enter the app's URL" };
  if (template.length > MAX_TEMPLATE_LENGTH) {
    return { ok: false, error: `The URL is longer than ${MAX_TEMPLATE_LENGTH} characters` };
  }

  const names = [...template.matchAll(PLACEHOLDER_RE)].map((m) => m[1]);
  const unknown = names.find((name) => !isPlaceholder(name));
  if (unknown) return { ok: false, error: `Unknown placeholder {${unknown}} — use ${list(allowed)}` };
  const misplaced = names.find((name) => !allowed.includes(name as AppPlaceholder));
  if (misplaced) {
    return { ok: false, error: `{${misplaced}} isn't available here — use ${list(allowed)}` };
  }
  if (requires && !names.includes(requires)) {
    return { ok: false, error: `The URL must contain {${requires}}` };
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

// The start URL: no file is involved, so it may only hand out `{returnUrl}`. Without it the app is a plain link.
export function checkStartTemplate(raw: string): TemplateCheck {
  return checkTemplate(raw, START_PLACEHOLDERS, null);
}

// The open URL: the whole point is handing over a file.
export function checkOpenTemplate(raw: string): TemplateCheck {
  return checkTemplate(raw, OPEN_PLACEHOLDERS, "fileUrl");
}

// Fills a template that passed its check. A single pass, so a substituted value (a model title containing "{returnUrl}", say) is never expanded again; missing values become empty strings.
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

// An app as the admin types it into the settings form.
export type AppConfigInput = {
  name: string;
  description: string;
  startUrl: string;
  openUrl: string;
  // Free-form, as typed (".3mf, step"); only read when there is an open URL.
  extensions: string;
};

export type AppConfig = {
  name: string;
  description: string;
  origin: string;
  startUrlTemplate: string | null;
  urlTemplate: string | null;
  extensions: string[];
};

// The whole form, checked as the server stores it. An app needs at least one of the two URLs, and both must be on one origin: that origin is the app's single CORS entry.
export function checkAppConfig(
  input: AppConfigInput,
): { ok: true; config: AppConfig } | { ok: false; error: string } {
  const name = input.name.trim();
  if (!name) return { ok: false, error: "Give the app a name" };
  if (name.length > 60) return { ok: false, error: "Keep the name under 60 characters" };
  const description = input.description.trim().replace(/\s+/g, " ");
  if (description.length > MAX_DESCRIPTION_LENGTH) {
    return { ok: false, error: `Keep the description under ${MAX_DESCRIPTION_LENGTH} characters` };
  }

  const start = input.startUrl.trim() ? checkStartTemplate(input.startUrl) : null;
  if (start && !start.ok) return { ok: false, error: `Start URL: ${start.error}` };
  const open = input.openUrl.trim() ? checkOpenTemplate(input.openUrl) : null;
  if (open && !open.ok) return { ok: false, error: `Open-a-file URL: ${open.error}` };
  if (!start && !open) {
    return { ok: false, error: "Enter a start URL, an open-a-file URL, or both" };
  }
  if (start?.ok && open?.ok && start.origin !== open.origin) {
    return {
      ok: false,
      error: `Both URLs must be on the same site (${start.origin} vs ${open.origin})`,
    };
  }

  let extensions: string[] = [];
  if (open) {
    const parsed = parseExtensionList(input.extensions);
    if (!parsed.ok) return parsed;
    extensions = parsed.extensions;
  }

  const origin = (start?.ok && start.origin) || (open?.ok && open.origin) || "";
  return {
    ok: true,
    config: {
      name,
      description,
      origin,
      startUrlTemplate: start?.ok ? start.template : null,
      urlTemplate: open?.ok ? open.template : null,
      extensions,
    },
  };
}

// Whether a launch of this kind may still save. Re-derived from the stored templates on every save-back request, so removing `{returnUrl}` from a URL voids the grants that URL handed out.
export function launchSavesBack(
  app: { startUrlTemplate: string | null; urlTemplate: string | null },
  kind: "start" | "file",
): boolean {
  const raw = kind === "start" ? app.startUrlTemplate : app.urlTemplate;
  if (!raw) return false;
  const check = kind === "start" ? checkStartTemplate(raw) : checkOpenTemplate(raw);
  return check.ok && check.savesBack;
}

// What a model page needs to offer an app in a file's menu. The template stays on the server: the link is built by the launch action, which also mints the tokens.
export type AppLaunchOption = { id: string; name: string; extensions: string[] };

export function appOpensFile(extensions: readonly string[], filename: string): boolean {
  return extensions.includes(fileExtension(filename));
}

// Ready-made entries for the settings form. They fill the form only: an admin still reviews and saves them, because registering an app sends it the catalog's files.
export const APP_PRESETS: readonly (AppConfigInput & { extensions: string })[] = [
  {
    // https://github.com/CNCKitchen/scanruler (AGPL-3.0). It fetches `?open=` with mode "cors" and names the file after the URL's last path segment. It exports by browser download only, so results come back as ordinary uploads: no {returnUrl}.
    name: "ScanRuler",
    description:
      "Measure 3D scans, clean up meshes and reverse engineer them into STEP solids, in the browser. Add what you export as a file or a new model.",
    startUrl: "https://scanruler.com/",
    openUrl: "https://scanruler.com/?open={fileUrl}",
    extensions: ".3mf, .step, .stp",
  },
  {
    // https://trailprint3d.com: GPX tracks or map areas to terrain models. The web app takes no URL parameters and exports by download, so it is a start link only.
    name: "TrailPrint3D",
    description:
      "Turn a GPX track or a map area into a printable terrain model. Export it as 3MF and add it with New model.",
    startUrl: "https://app.trailprint3d.com/",
    openUrl: "",
    extensions: "",
  },
];
