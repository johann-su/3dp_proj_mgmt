-- App icons: the tile picture in Settings → Apps and on the Apps page, as a small WebP data URL. The server fetches it from the app's manifest (or its page's favicon) when an admin installs or updates the app, so members' browsers never contact the app's site to show it. Null shows a letter tile.
ALTER TABLE "apps" ADD COLUMN IF NOT EXISTS "icon" text;
