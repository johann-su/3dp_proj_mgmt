// What an app may do, as names an admin approves (Settings → Apps) and the catalog enforces. A permission only counts if something checks it. Each one here names its enforcement point, and an app's approved set (`apps.permissions`) is what those points read. Pure, so the rules are unit-tested. See docs/architecture/apps.md#permissions.
//
// Some things are deliberately not grantable at all: deleting or trashing, public share links, anything owner-gated, user management. An app can only add things and leave a history.

export const APP_PERMISSIONS = {
  // Checked by the file launch action (appLaunchUrl) and the open-file menu listing (listLaunchableApps).
  "open-files": {
    label: "Opens files",
    describe: (extensions: readonly string[]) =>
      `Receive the files members open in it${extensions.length ? ` (${extensions.join(", ")})` : ""}, one at a time, through a link that works for 10 minutes`,
    available: true,
  },
  // Checked by the save-back route for mode=new, and for saving into a model the same launch created.
  "create-models": {
    label: "Creates models",
    describe: () => "Create new models in the catalog, owned by the member who opened it, and save new versions of those",
    available: true,
  },
  // Checked by the save-back route for add/replace on a model that existed before the launch.
  "save-versions": {
    label: "Saves versions",
    describe: () => "Add files and save new versions on the models members open it from",
    available: true,
  },
  // Reserved for searching and reading the catalog during a launch. Not offered yet: a manifest that requires it can't be installed, and an optional request for it is shown as unavailable.
  "read-catalog": {
    label: "Reads the catalog",
    describe: () => "Search and read the whole catalog while a member has it open",
    available: false,
  },
} as const;

export type AppPermission = keyof typeof APP_PERMISSIONS;

export function isAppPermission(name: unknown): name is AppPermission {
  return typeof name === "string" && Object.hasOwn(APP_PERMISSIONS, name);
}

export function isAvailablePermission(name: AppPermission): boolean {
  return APP_PERMISSIONS[name].available;
}

// The stored set, read defensively: unknown or unavailable names are dropped, so a row can't grant something nothing enforces.
export function grantedPermissions(stored: readonly string[] | null | undefined): AppPermission[] {
  return (stored ?? []).filter(
    (p): p is AppPermission => isAppPermission(p) && isAvailablePermission(p),
  );
}

// What an app added through the manual form may do, derived from its URLs so the form and its permissions can't disagree: an open URL receives files, and {returnUrl} in the open URL may add, replace or start a new model (what manual apps could always do), in the start URL create models.
export function derivePermissions(config: {
  urlTemplate: string | null;
  startUrlTemplate: string | null;
}): AppPermission[] {
  const saves = (t: string | null) => !!t && t.includes("{returnUrl}");
  const set = new Set<AppPermission>();
  if (config.urlTemplate) set.add("open-files");
  if (saves(config.urlTemplate)) {
    set.add("save-versions");
    set.add("create-models");
  }
  if (saves(config.startUrlTemplate)) set.add("create-models");
  return ORDER.filter((p) => set.has(p));
}

const ORDER: AppPermission[] = ["open-files", "create-models", "save-versions", "read-catalog"];

export function sortPermissions(list: Iterable<AppPermission>): AppPermission[] {
  const set = new Set(list);
  return ORDER.filter((p) => set.has(p));
}

// Whether a launch of this kind gets a save-back grant at all: a start launch can only begin by creating a model, a file launch by either saving onto its model or making a new one.
export function launchCanSave(kind: "start" | "file", permissions: readonly AppPermission[]): boolean {
  return kind === "start"
    ? permissions.includes("create-models")
    : permissions.includes("save-versions") || permissions.includes("create-models");
}
