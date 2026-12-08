# Phase 0 spikes

Goal: confirm the ACC/APS behaviors the design depends on, against the real hub, before building the app.
Write each spike as a small TypeScript script in `spikes/` (Node 20+, `tsx` to run, native fetch).
Record every outcome in `SPIKE_RESULTS.md` (result, evidence, fallback taken). Endpoint paths below are
starting points: verify each against the current APS reference and note corrections in the results file.

Base URL: `https://developer.api.autodesk.com`. Use a throwaway test folder in the template project and a
test community project; never touch real content.

## Running S1-S3
Easiest: sign in at https://plat-wheat.vercel.app/admin and run them from the page (same checks,
`web/src/lib/aps/checks.ts`; each run is logged as `[plat-check]` in Vercel's runtime logs). The scripts below
do the same from a laptop.

Run from a machine that can reach APS (the cloud sandbox can't), Node 20.6+:
1. In the APS app, add `http://localhost:8080/callback` as a callback URL; make sure the app is added to the ACC
   account as a custom integration. Copy `.env.example` to `.env` at the repo root and fill in the APS client id/secret.
2. `cd spikes && npm install`
3. `npm run s1` signs you in (browser opens; the token is cached in `.token.json`, git-ignored) and prints hubs
   and projects (`npm run s1 -- --match Plat` to filter). Put the hub and project ids in `.env`, run it again to
   list the template project's folders, then set `TEMPLATE_TEST_FOLDER_URN`.
4. `npm run s2` creates the 18 definitions on the test folder and probes duplicates, edits, project-level reads and
   subfolder inheritance. Ids land in `spikes/out/attribute-ids.json`.
5. `npm run s3` uploads the Beckman DXF, writes attributes right away (with retries, timed), reads them back,
   uploads v2 and checks carry-forward. Then mark an attribute required on a second folder in the ACC UI and run
   `npm run s3 -- --folder <that folder's urn>` for the holding-area test.
Every run writes a log to `spikes/out/` (git-ignored): each call's method, path, status and time, never the token.

## S1. Auth and discovery (prerequisite for everything)
- 3-legged OAuth, authorization code flow with a local callback (`APS_CALLBACK_URL`, e.g. http://localhost:8080/callback).
  Authorize: `GET /authentication/v2/authorize` ; token: `POST /authentication/v2/token`.
  Scopes: `data:read data:write data:create account:read account:write`.
- Cache the token in memory (or `.token.json`, git-ignored) and refresh with the refresh token.
- List hubs (`GET /project/v1/hubs`), projects, top folders; print the IDs needed by `.env`.
- Done when: one command logs in and prints hub, template project, template test folder, community test project.

## S2. Attribute bootstrap
- For each entry in `acc/attribute_definitions.json`:
  `POST /bim360/docs/v1/projects/{projectId}/folders/{folderId}/custom-attribute-definitions`.
- Then read them back (folder-level GET, and the project-level definitions endpoint if available).
- Test: creating a definition whose name already exists; any way to edit dropdown values.
- Done when: all 18 exist on the test folder; the `arrayValues` body shape is confirmed; returned IDs saved
  (they map to the `acc_attribute_definitions` table).

## S3. Upload and write attributes
- Upload `customers/lennar/fixtures/beckman/1318_Beckman_L.dxf` (also try a DWG saved from it in AutoCAD):
  1. `POST /data/v1/projects/{b.projectId}/storage` (target = test folder)
  2. `GET  /oss/v2/buckets/{bucket}/objects/{object}/signeds3upload` -> PUT bytes -> `POST` same path with `uploadKey`
  3. `POST /data/v1/projects/{b.projectId}/items` (first version)
- Immediately: `POST /bim360/docs/v1/projects/{projectId}/versions/{versionUrn}/custom-attributes:batch-update`
  with values from `customers/lennar/fixtures/beckman/1318_Beckman_L.meta.json` (Plan Code 1318, Plan Name Beckman, Beds 3...).
- Read back with `POST /bim360/docs/v1/projects/{projectId}/versions:batch-get`.
- Upload a second version; confirm attribute values carry forward.
- Mark one attribute required on a second test folder, upload there, confirm the holding-area behavior.
- Done when: the file shows correct attributes in the ACC UI, and required-attribute behavior is documented.

## S4. Locking
- Read `reserved`, `reservedUserName`, `reservedTime` from the item.
- Try to lock: `PATCH /data/v1/projects/{b.projectId}/items/{itemId}` with `attributes.reserved = true`.
  Then unlock with `reserved = false`.
- With the file locked by user A (via Desktop Connector or the UI), try an attribute batch-update as user B.
- Done when: we know whether the API can lock (not just unlock) and what error a blocked attribute write returns.

## S5. Webhooks
- Register on the test folder: `POST /webhooks/v1/systems/data/events/{event}/hooks`
  with `{ "callbackUrl": WEBHOOK_CALLBACK_URL, "scope": { "folder": "<folder urn>" } }` for
  `dm.version.added`, `dm.version.modified`, `dm.lineage.reserved`, `dm.lineage.unreserved`.
- Callback: a tiny local server exposed through a tunnel (cloudflared or ngrok) that logs payloads to disk.
- Trigger each: upload a version, lock/unlock in the UI, and edit a custom attribute value in the ACC UI.
- Done when: we know which events fire for attribute edits (if none, the nightly reconcile is the fallback).

## S6. Template -> community copy
- Download the Beckman version (signed S3 download) and upload it into the community test project
  `01_Models/` as a new item, streaming without writing to disk. Then write Source Template and Source Version.
- Done when: timing and failure modes are recorded; the copy is visible with lineage attributes.

## S7. Community provisioning
- Admin API: create a project from an ACC template project
  (`POST /construction/admin/v1/accounts/{accountId}/projects` with `template.projectId`), assign a
  project admin, poll until ready.
- Check whether folder custom attribute definitions came over from the template. If not, run S2 against it.
- Create the folder skeleton (`01_Models`, `02_Lots`) if the template doesn't carry it.
- Done when: one command provisions a ready community project and reports what the template did and didn't carry.

## S8. Lots as Locations
- Create Phase 1 > Block A > Lot 01..05 in the community test project:
  `POST /construction/locations/v2/projects/{projectId}/trees/default/nodes` (Area nodes, parentId chain).
- Done when: the tree shows in ACC, node IDs saved (they map to `lots.acc_location_id`).

## Not in this kit (separate spikes)
- WebView2 inside AutoCAD with Autodesk sign-in and the builder's SSO (plugin side).
- Resolving a Desktop Connector local path from an ACC item ID (plugin side).
- Image model bake-off for renderings (3 providers x the render inputs in `customers/lennar/fixtures/beckman/`).
- Whether Forma Board AI rendering has an API.
