import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { and, desc, eq, inArray, isNull } from "drizzle-orm";
import { ArrowLeft } from "lucide-react";
import { db } from "@/db";
import { appModels, apps, modelFiles, models, user } from "@/db/schema";
import { getSession, signInRedirect } from "@/lib/auth";
import { fileSrc } from "@/lib/file-token";
import { GALLERY_KINDS } from "@/lib/file-kind";
import { fileToReopen } from "@/lib/apps/reopen";
import { appNetwork } from "@/lib/apps/reachability";
import { AppIcon } from "@/components/app-icon";
import { Badge } from "@/components/ui/badge";
import { appCardData } from "../app-card-data";
import { AppNetworkNote } from "../app-network";
import { OpenAppButton } from "../open-app-button";
import { MadeWithList, type MadeModel } from "./made-with-list";

export const dynamic = "force-dynamic";

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// The most models listed; the catalog's own listings hold the rest.
const LIMIT = 100;

// One app's page for members: open it, and get back to what it worked on. Every model the app saved to is listed, the ones it created and the ones it was opened on and saved back to (app_models records both; trashed ones are left out), most recent save first, each reopening in the app on the file it saved. Members only, like the Apps page; a disabled app is gone here too.
export default async function AppPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) redirect(await signInRedirect());

  const { id } = await params;
  if (!UUID_RE.test(id)) notFound();
  const app = await db.query.apps.findFirst({ where: and(eq(apps.id, id), eq(apps.enabled, true)) });
  if (!app) notFound();
  const card = appCardData(app);

  const made = await db
    .select({
      id: models.id,
      title: models.title,
      ownerId: models.userId,
      ownerName: user.name,
      created: appModels.created,
      savedAt: appModels.savedAt,
      savedFileId: appModels.fileId,
    })
    .from(appModels)
    .innerJoin(models, eq(models.id, appModels.modelId))
    .innerJoin(user, eq(user.id, models.userId))
    .where(and(eq(appModels.appId, app.id), isNull(models.deletedAt)))
    .orderBy(desc(appModels.savedAt))
    .limit(LIMIT);
  const files = made.length
    ? await db
        .select({
          id: modelFiles.id,
          modelId: modelFiles.modelId,
          filename: modelFiles.filename,
          kind: modelFiles.kind,
          position: modelFiles.position,
          animated: modelFiles.animated,
        })
        .from(modelFiles)
        .where(inArray(modelFiles.modelId, made.map((m) => m.id)))
    : [];

  const list: MadeModel[] = made.map((m) => {
    const own = files.filter((f) => f.modelId === m.id);
    const cover = own
      .filter((f) => (GALLERY_KINDS as readonly string[]).includes(f.kind))
      .sort((a, b) => a.position - b.position)[0];
    return {
      id: m.id,
      title: m.title,
      by: m.ownerId === session.user.id ? null : m.ownerName,
      edited: !m.created,
      savedAt: m.savedAt.toISOString(),
      cover: cover ? { src: fileSrc(cover.id), animated: cover.animated, video: cover.kind === "video" } : null,
      reopenFileId: card.opensFiles ? fileToReopen(own, m.savedFileId, app.extensions) : null,
    };
  });

  const canCreate = card.permissions.includes("create-models");
  const canVersion = card.permissions.includes("save-versions");

  return (
    <div className="mx-auto max-w-4xl px-4 py-8">
      <Link
        href="/apps"
        className="mb-6 inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="size-4" />
        Apps
      </Link>

      <header className="flex flex-wrap items-start gap-4">
        <AppIcon name={app.name} icon={app.icon} className="size-14 rounded-xl text-xl" />
        <div className="grid min-w-0 flex-1 basis-64 gap-1">
          <h1 className="text-2xl font-semibold">{app.name}</h1>
          <AppNetworkNote network={appNetwork(app)} name={app.name} />
          {app.description && <p className="text-muted-foreground">{app.description}</p>}
        </div>
        <OpenAppButton app={card} />
      </header>

      <section className="mt-10 grid gap-3">
        <h2 className="text-lg font-semibold">Saved from {app.name}</h2>
        {list.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {card.startSavesBack
              ? `Nothing yet. Open ${app.name} and save: your first save creates a model, and it shows up here.`
              : `Nothing yet. Models ${app.name} saves to show up here.`}
            {card.opensFiles && canVersion && " So does a model you open in it from its file and save back to."}
          </p>
        ) : (
          <MadeWithList appId={app.id} appName={app.name} models={list} />
        )}
        {list.length === LIMIT && (
          <p className="text-sm text-muted-foreground">The {LIMIT} newest are listed.</p>
        )}
      </section>

      {(card.opensFiles || canCreate || canVersion) && (
        <section className="mt-10 grid gap-3 text-sm">
          <h2 className="text-lg font-semibold">How it works with the catalog</h2>
          <ul className="grid gap-2 text-muted-foreground">
            {card.opensFiles && (
              <li className="flex flex-wrap items-center gap-1.5">
                Opens
                {app.extensions.map((ext) => (
                  <Badge key={ext} variant="outline" className="font-mono text-[11px]">
                    {ext}
                  </Badge>
                ))}
                files. To work on one you already have, choose {app.name} in the file&apos;s download menu on its
                model page.
              </li>
            )}
            {canCreate && <li>Saving in it creates a model owned by you; later saves add versions to that model.</li>}
            {canVersion && <li>Opened from a model&apos;s file, it can save new versions of that model.</li>}
          </ul>
        </section>
      )}
    </div>
  );
}
