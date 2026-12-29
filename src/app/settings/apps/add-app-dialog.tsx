"use client";

// The Add app dialog: a verified app, a third-party manifest, or the manual form. Each path ends on the new app's page.

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Plus } from "lucide-react";
import { createApp, type AppInput } from "./actions";
import { AppForm, EMPTY_APP } from "./app-form";
import { ManifestUrlInstall, VerifiedApps, type VerifiedItem } from "./manifest-install";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";

export function AddAppDialog({ verified }: { verified: VerifiedItem[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  // Remounted on every open, so a half-done review from last time doesn't linger.
  const [session, setSession] = useState(0);

  function done(id: string) {
    setOpen(false);
    router.push(`/settings/apps/${id}`);
    router.refresh();
  }

  async function createManual(input: AppInput) {
    const res = await createApp(input);
    if (res.error || !res.id) {
      toast.error(res.error ?? "Adding the app failed");
      return false;
    }
    toast.success(`${input.name.trim()} added`);
    done(res.id);
    return true;
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setSession((n) => n + 1);
      }}
    >
      <DialogTrigger asChild>
        <Button>
          <Plus className="size-4" />
          Add app
        </Button>
      </DialogTrigger>
      {/* Anchored near the top rather than centred, so switching between tabs of different heights doesn't make it jump. */}
      <DialogContent className="top-[8vh] translate-y-0 sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add an app</DialogTitle>
          <DialogDescription>You see what an app may do before anything is installed.</DialogDescription>
        </DialogHeader>
        <Tabs key={session} defaultValue={verified.some((app) => !app.installed) ? "verified" : "manifest"}>
          <TabsList>
            <TabsTrigger value="verified">Verified</TabsTrigger>
            <TabsTrigger value="manifest">From a manifest</TabsTrigger>
            <TabsTrigger value="manual">Manually</TabsTrigger>
          </TabsList>
          <TabsContent value="verified">
            <VerifiedApps apps={verified} onInstalled={done} />
          </TabsContent>
          <TabsContent value="manifest">
            <ManifestUrlInstall onInstalled={done} />
          </TabsContent>
          <TabsContent value="manual" className="grid gap-4">
            <p className="text-sm">
              For apps without a manifest. What the app may do follows from the URLs you enter.
            </p>
            <AppForm initial={EMPTY_APP} submitLabel="Add app" onSubmit={createManual} />
          </TabsContent>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}
