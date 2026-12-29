-- Verified apps replace the manifests that shipped with Print Vault: their manifests are now read from each app's own repository (src/lib/apps/verified/). The stored id keeps its shape, `<scheme><id>@<address>`, with the new scheme.
UPDATE "apps" SET "manifest_url" = 'verified:' || substring("manifest_url" from 13) WHERE "manifest_url" LIKE 'first-party:%';
