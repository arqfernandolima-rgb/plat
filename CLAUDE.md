# Plat

Plat is a plan library for production homebuilders: template plans stored in Autodesk Forma / ACC Docs, a web
app for metadata and search, and an AutoCAD plugin for authoring. It carries every plan from template to
community to lot. Built by an Autodesk Solutions Engineer as a reusable proof of concept: it must work end to
end against a real ACC hub, but it is not production software.

Plat is builder-neutral. Customer-specific data (names, divisions, materials, demo plans) lives under
`customers/<builder>/`. The first customer dataset is Lennar (`customers/lennar/`), built from Lennar's
public plan names, collections and exterior descriptions with generated geometry.

Living plan (architecture, decisions, Lennar library data, schema): https://claude.ai/code/artifact/4c9916cb-4b60-47ef-8091-bf9f9d84e8ce

## Demo story
1. A messy plan library is audited (inconsistent drawings, duplicates across divisions, missing metadata).
2. It becomes a searchable plan library with metadata, cost ranges, where-used communities and AI renderings;
   duplicates and incomplete plans go to a review queue to be completed, kept, merged or retired.
3. An architect finds a template (keyword or plain language), opens it in AutoCAD, saves it into a community project.
4. A lot sells; a lot-specific plan is generated automatically (swing, facade, options, lot number).
5. Construction work (RFIs, punch lists, photos) is tied to that lot through ACC Locations.
6. When a template or community model changes, everything built from it is flagged. Nothing auto-updates.

## Architecture
- **Storage:** ACC/Forma Docs. One plan library project, "Plat - Plan Library" (architects: View+Download,
  librarians: Edit), and one ACC project per community. The plan library project is b.9d1e0a30-e47b-421b-affb-ef962e741de4 (hub TS
  Construction), published Dec 8 2026: 59 folders, 150 files. Community folder tree: `acc/folder_structure.json` (00 Community ... 03 - Plan Models,
  04 - Lots/Phase/Block/Lot, ... 99 - Archive); Plat manages Plan Models and Lots and puts the custom attributes on
  them. `/admin` step 5 creates the tree in a project (missing folders only, never renames or deletes); step 6
  fills the sample community project from `web/src/data/community_sample.json` (model and lot folders, uploads,
  custom attributes; skips files already there, fixes their attributes, time-boxed to ~230 s per run) and records
  every sample folder and file with its Forma link through `community_files_record()` (`db/010`); "Check what's
  there" (the dry run) records them too, since that only reads Forma.
  Plan library tree: `acc/library_structure.json` (00 - Library Standards: CTB and Materials.csv; 01 - Templates /
  <Division> / <code> <Name> with the template DXF, sheets PDF and CTB plus a Renderings folder for the approved
  renderings and a Takeoff folder for the quantity takeoff workbook `<code>_<Name>_takeoff.xlsx` (`lib/takeoff.ts`:
  Summary sheet with SUMIFS per facade and option, Takeoff sheet with quantity x unit cost; written by `lib/xlsx.ts`,
  no dependency, byte-stable so only a changed takeoff gets a new version; file role `takeoff`, `db/011`); 90 - Legacy Imports for archive copies; 99 - Retired). `/admin` step 7 (`lib/aps/library.ts`) publishes
  the live library there: only on a project whose name contains "Plan Library" (`LIBRARY_PROJECT_MATCH`), creates
  missing folders, the attribute definitions on 01, 90 and 99 (kinds template and rendering in `attribute_map`), uploads
  with attributes (template files: Plan Code ... Min Lot Width plus Facades, Revision and Plat Link, a link back to the
  plan page; renderings: Plan Code, Plan Name, Division, Facade, Style, Plat Link), fixes attributes on files already
  there, and uploads a new version when a file changed (storage size for drawings; another approved rendering). Each
  run records folders and files (version, Forma web link) through `forma_record()` into `acc_folders` and `acc_files`
  (`templates.dwg_file_id`, `renderings.image_file_id`) plus a `jobs` row; the plan page links to the plan folder,
  drawing, sheets and renderings in Forma (`v_forma`), and library cards say "In Forma". Time-boxed like step 6.
  ACC owns files, versions, permissions, locks.
- **Database:** Supabase Postgres (`db/`). Owns the plan model, lineage, search, renderings, audit findings.
  A curated set of fields is written through to ACC custom attributes (`attribute_map` table). `006_app.sql`
  adds the app areas: community directory columns, `activity` (Home feed), library health (`plan_checks`,
  `plan_similarity`, `review_decisions`, `plan_tasks`), cost (`cost_items`, `unit_costs`, `template_quantities`,
  view `v_cost_parts`), and the read views `v_library` (usage, health, findings, decisions, tasks, similar, cost),
  `v_communities`, `v_activity`. `review_decide()` records Complete / Keep both / Merge / Retire; it runs only
  with the secret key (role check inside) and changes Plat records only, never ACC files. `007_renderings.sql`
  adds AI renderings: columns on `renderings` (variant, image_url, check_result, scene ...), the public storage
  bucket `renderings`, `v_renderings`, and `rendering_decide()` (approve/reject; one approved rendering per facade;
  rescores REND-FACADES as 15 points spread over the plan's facades; posts to the feed). `009_onboarding.sql` adds
  community location and onboarding columns (address, ZIP, lat/lng, timezone, lots planned, picture, Forma link,
  `onboarding` jsonb with stage, picked models and a log), `acc_files.community_model_id`, and `community_onboard()`
  (secret key only; actions save, project, stage, models, picture, done). `010_community_files.sql` ties
  `acc_folders`/`acc_files` to a community, model and lot, adds `community_files_record()` and gives
  `v_communities` each model's Forma folder and each lot's Forma folder, model drawing and files.
- **Community onboarding:** `/communities/new` (wizard: community and address, models picked from the plan library,
  hub and project template, then a run). Each step is its own server action the browser drives, so none runs past
  the 300 s limit and a stopped run continues where it left off (`?from=<slug>` reopens it; every step reuses what
  exists): save in Plat -> create the Forma project with the Admin API (from a template project whose name contains
  "Community Template" when the hub has one, else blank; address, timezone, job number = community code; the signed-in
  user added as project admin) -> poll until the project is active with Project Files -> folders and custom attributes
  (`provisionCommunity`, same as `/admin` step 5) -> copy each model's drawing and sheets from Plat - Plan Library
  into `03 - Plan Models/<code> <Name>/` as `<CODE>_<plan>_<Name>.dxf` and `_sheets.pdf`, attributes written and read
  back, Source Version = the library file version (so `v_stale_community_models` flags a newer library file) -> a
  made-up aerial picture (`lib/community-picture.ts`, Gemini from up to three of the models' approved renderings,
  stored in the renderings bucket under `communities/`, labeled an illustration wherever it shows) -> done (activity
  "onboarded into Forma"). Code in `lib/aps/onboard.ts`; shared Data Management helpers in `lib/aps/files.ts`.
- **Add a plan:** `/plans/new` takes a DXF (and its sheet set PDF). `lib/dxf.ts` reads ASCII DXF (header, layouts and
  their plot style, model space and layout entities, block attributes, LWPOLYLINE with bulges, PLANLIB XDATA, hatch
  boundaries, multileader block attribute values); `lib/plan-intake.ts` reads the plan from it: title block (name, code,
  division "(HOU)", collection, revision), rooms from A-AREA + PLANLIB merged by zone id (beds = ownbed/suitebed/bedN,
  full baths = ownbath/suitebath/bathN, half baths = powderN, heated = secondary/owner/living/service/wet), footprint
  from level-1 zones without porch and patio, garage bays from garage widths, facades from `A2.n Elevation - Facade X`
  layouts and FAC-X-ELEV layers with style text and keynoted materials, options from OPT- layers, the ground floor
  front order from A-ELEV-OPNG; it matches the sidecars of all 26 library plans. It runs the audit's drawing and
  standard checks (`STD-ROOMS` here compares each zone's stated area with its outline; `STD-CTB` reads the layouts'
  plot style), the floor-plan part of the similarity against the library (exterior by materials only until rendered),
  and draws SVG previews of each floor and elevation (rasterized to PNG in the browser and stored). `lib/plan-score.ts`
  (shared with the page) adds the metadata checks from the form and routes the plan: a possible duplicate (floor plan
  >= 0.92) or a drawing/standard/metadata check short sends it to Needs review (DUP-CANDIDATE, GAPS or INCOMPLETE),
  otherwise it is released into the library; renderings and the takeoff come after intake as plan tasks. Saving
  (`plan_add()`, `db/012`) stores the plan, rooms, facades, materials, options, checks, findings (a duplicate is flagged
  on the other plan too), similarity, tasks and a feed entry; files and previews go to the renderings bucket under
  `uploads/<code>/` and `templates.extra.assets` (same shape as `assets.json`; `assetsFor(t)` falls back to it, so cards,
  the plan page, renderings and publishing work for added plans). Then it publishes that one plan to Plat - Plan
  Library (`publishLibrary(..., only)`). Sample drawings: `customers/lennar/make_samples.py` writes Bayberry (new,
  clean), Sandpiper (Oxford's plan with Tampa facades) and Linden (legacy layers, loose notes, blank title fields) to
  `web/public/samples/`. Server action bodies are capped at 4 MB (`experimental.serverActions.bodySizeLimit`).
- **Forma round trip: real DWGs and new versions.** The generator and intake write DXF; cloud AutoCAD (Automation API
  for AutoCAD, `lib/aps/automation.ts`, activity `PlatConvert+plat` on the APS app's own `code:all` token, engine
  AutoCAD 2026) opens a drawing and saves it as DWG: `/admin` step 8 (`lib/aps/convert.ts`, `toDwg()` in `lib/aps/dwg.ts`)
  posts the DWG as a new version of the same Forma item renamed `.dwg` (history, links and custom attributes carry on,
  about 7 s per drawing), `forma_converted()` (`db/015`) records it and keeps current community models and lot plans
  current. Newly added plans (after publishing) and filed lot plans are converted right away; onboarding copies keep the
  library file's extension; the sample fill and the library publisher treat a `.dwg` as the same file and never write over
  it. Step 9 turns on `dm.version.added` webhooks on each project's Project Files folder (`registerHooks`, secret
  `hookSecret()`; onboarding's last step does it for the new project); `/api/forma/hook` checks `x-adsk-signature`, stores the event once (`webhook_events`) and, after the
  response, reads the version with the stored service session (`service_tokens`, the signed-in user's tokens sealed like
  the cookie, saved at sign-in and on every refresh, since refresh tokens are single-use): `processVersion()`
  (`lib/aps/forma-sync.ts`) skips Plat's own writes (`acc_files.plat_write_at`, 15 min), reads a DWG through DXFOUT
  in cloud AutoCAD (via a short stop in the storage bucket), runs the intake reader with areas measured from the room
  outlines (`"drawn"`: an AutoCAD stretch doesn't update PLANLIB data), and `forma_version_record()` updates the template
  (heated area, rooms, program, footprint, revision; `extra.forma_version` with the changes), community model or lot,
  counts what is now behind, posts "New version" to the feed and writes Heated SF, Beds, Baths, Garage and Revision back
  onto that version's Forma attributes. The plan page shows "Version N saved in Forma ... by ..." with the changes and a
  "Check Forma for a new version" button (same path without a webhook; step 9 also has "Check now"). `/api/aps/edit`
  (console header) simulates an architect's edit: cloud AutoCAD runs script lines (e.g. a STRETCH) on the latest version
  and saves a new DWG version that the webhook reads like any other. Bayberry 2186 is the live example (rear stretched
  2 ft: 2,185 -> 2,265 sf, version 3).
- **Takeoff workbooks edited in Forma.** A new version of a plan's takeoff workbook (Excel through Desktop Connector, or
  an upload) comes in on the same webhook: `processVersion()` reads the Takeoff sheet (`readTakeoffWorkbook()` in
  `lib/takeoff.ts` over `readSheet()` in `lib/xlsx.ts`, columns found by header name, Excel's shared strings or Plat's
  inline strings) and `takeoff_workbook_record()` (`db/016`) compares it: a unit cost that differs from the division's
  price changes it for the whole division (`unit_costs`, `edited_at`/`edited_by`), a quantity that differs changes that
  plan's line (`template_quantities`); it records the version, posts "Cost update" to the feed and puts `extra.cost_update`
  on every repriced plan (the plan page's cost section shows it, via `v_forma.cost_update`). The hook then publishes the
  repriced plans' workbooks again (`republishTakeoffs()`, `publishLibrary(..., [codes])`), so every workbook in Forma
  carries the new price. The plan page's "Check Forma for a new version" reads workbooks too. `/api/aps/edit` with
  `{item, cells: {"H17": 9.75}}` sets cells of the Takeoff sheet and uploads a new version (`patchCells()`), standing in
  for an estimator. Live example: Houston brick veneer $8.50-$11.00 -> $9.75-$12.50 per sf from Bayberry's workbook
  (version 2): 10 Houston plans repriced, 10 workbooks versioned in 23 s.
- **Showcases: lot sale, Forma Build, Forma Takeoff, Insights card.** A builder runs the business in other systems, so
  these show how Plat would connect, not a full workflow. Sell a lot (`/communities/<slug>`, open lots from
  `communities.site` blocks; `lib/aps/lots.ts`): pick plan, facade, swing and options -> the Python function
  `web/api/lotplan.py` (vendored generator in `web/api/_gen`, copied by `generator/sync_web.py`; auth header
  `x-plat-key` = sha256("plat-lotplan:" + APS_CLIENT_SECRET); ezdxf fonts come from matplotlib's on Vercel) draws the lot
  plan and plot plan -> stored under `communities/<slug>/lots/<key>/`, `lot_sell()` -> filed in Forma under
  `04 - Lots/Phase/Block/Lot` with attributes -> placed in Build. Forma Build (`lib/aps/build.ts`): "Connect to Forma
  Build" creates a Phase > Block > Lot location per homesite, an asset category Homes (one subcategory per model), the
  status set "Home stages" (Sold ... Closed) and six home attributes, and one asset per sold lot; "Refresh from Forma
  Build" reads asset statuses, issues and RFIs back (`field_record()`): an issue of type "Plan template" (category Plan
  Library, made in the Issues settings UI) raises a FIELD-ISSUE finding on the lot's plan. The same read runs on its own
  when an issue is created, edited, deleted or restored in a community's project: `/admin` step 9 (and onboarding) signs
  up for `autodesk.construction.issues` webhooks per community, and `/api/forma/hook` waits 4 s so only the last event
  of a burst reads Forma (`syncField`), then refreshes the pages; Home says when issues were last read. `v_community_health` feeds
  the health panel and `/cards/community/<slug>`, a standalone card for a Forma Home partner card (Customize -> Card
  library -> generic partner card -> URL; CSP `frame-ancestors 'self' https://*.autodesk.com`); Grand Magnolia's
  project dashboard has it, widened to two columns. Forma Takeoff (`lib/aps/forma-takeoff.ts`, plan page section
  "Forma Takeoff"): "Set up" publishes the cost items as the classification "Plat cost items" in the plan library
  project and creates the package `<code> <Name>`; an estimator adds the sheets, makes types classified with cost items
  (UI only) and measures; "Read the takeoff" maps each type to its cost item (classification node id -> node code), each
  sheet to a facade (the facade whose `layout_name` starts with the sheet number) and an OPT- type name to an option,
  then `takeoff_record()` (`db/014`): a floor plan measurement replaces the line, an elevation measurement replaces the
  line's generated front part (`front_qty`, from the generator's `takeoff.front`) and keeps the sides and rear; the page
  shows measured vs. drawing. Bayberry 2186 is the live example (slab 2,571 sf vs 2,625, Facade P front brick 231 sf vs
  197). `/api/aps` is a Forma API console for the signed-in user (POST `{method, path, body}` with header
  `x-plat-console: 1`, paths under construction/, data/v1/, project/v1/, bim360/docs/v1/; logged as `[plat-console]`).
- **Web app:** Next.js 16 on Vercel (`web/`, Vercel root directory `web`). Brand: the Plat mark is a plat map of three
  lots in a row, the last one sold in non-photo blue (`src/app/brand.tsx`, `PlatMark`; a 16-grid drawing below 24 px), in
  a black header; favicon.ico (16 + 32), `icon.svg` (white lines in dark mode), `apple-icon.png`, `manifest.ts` with
  `public/icon-192.png` and `icon-512.png`. Type is IBM Plex Sans (`@fontsource-variable/ibm-plex-sans`); the `lettering`
  class sets tabular figures for names, numbers and schedules. Page icons (24 px grid, 1.75 stroke, square ends) are in
  `src/app/icons.tsx`. The design canvas "Plat home and brand" holds the options. Pages: Home (`/`: "Every plan, from
  template to lot.", a short intro, the key numbers as links, "Needs you today" (overdue and soon-due field items from
  Forma Build, then the review queue), what Plat does, what changed with an icon per kind, active projects, library
  health), How it works (`/how-it-works`, linked beside Forma setup: an explainer for customers with the big picture, the
  six steps from library to lot with the APIs each uses, every API with its calls (folded), the folder trees and the
  attribute matrix read from `src/data/acc_*.json`, and the platform facts in plain words; keep it in step when an API
  or a folder changes), Plan Library (`/plans`, search with state,
  price and health filters; plans carry only the states they are used in, no community or city), plan detail
  (`/plans/<code>`: cost to build per facade/option, takeoff in Forma, used in (states),
  library health with decisions), review queue (`/plans/review`), renderings (`/plans/renderings`: generate queue,
  automatic check, approve/reject, bulk approve of what passed), Communities (`/communities`: In Forma cards with the
  community picture, homesites sold of planned, models and the Forma link, then the directory with Onboard links;
  `/communities/<slug>` with picture, snapshot, lot totals and progress bar, and a lot table whose links all open
  Forma: lot folder, model drawing, drawing, plot plan and permit set; model cards open the model in Forma, or the
  template in the plan library project for directory communities; no links out to the builder's public listings), onboarding (`/communities/new`), Forma setup (`/admin`). UI copy says Forma; code, tables and IDs keep
  `acc`. The plan page shows every facade side by side (approved
  rendering, else the elevation) with its style and cost range, no tabs; cost to build is one table with a column
  per facade; library cards use the approved rendering. `/templates/<code>` redirects to `/plans/<code>`. Data comes
  from `v_library`, `v_communities` and `v_activity` when `SUPABASE_URL` and a key are set (the publishable key is
  enough: RLS allows reading the catalog only; review and rendering decisions need `SUPABASE_SECRET_KEY` or
  `SUPABASE_SERVICE_ROLE_KEY`), otherwise
  the bundled snapshots `web/src/data/{library,communities,activity}.json`. Data reads are cached
  (`"use cache"`, tag `plat-data`, minutes) and a decision calls `updateTag`. Drawings are static files in `web/public/library/<code>/`
  until ACC is wired in (`customers/lennar/build_catalog.py` publishes them; `prototype/web_assets.py` did Beckman).
  `web/src/data/assets.json` lists per plan: elevation images, `plans` (one image per level), files, `front` (ground
  floor openings left to right; `build_catalog.py --front-only` refreshes it).
  The backend holds APS 3-legged tokens. The browser and the plugin never see APS tokens; the plugin only
  receives presigned S3 URLs. Sign-in: `/api/auth/login[?next=/path]` -> Autodesk -> `/api/auth/callback` (back to
  `next`, default `/admin`)
  (`APS_CALLBACK_URL`, must be registered on the APS app); tokens sit in an AES-GCM encrypted HTTP-only cookie
  keyed from `APS_CLIENT_SECRET` (POC; background jobs will need server-side storage). `/admin` runs the
  Phase 0 checks S1-S3 with the signed-in user's token and logs each run as `[plat-check]` in Vercel's logs.
- **Renderings:** `web/src/lib/render.ts`, Gemini (`GEMINI_KEY`, model `gemini-3.1-flash-image`, v1beta
  `generationConfig.imageConfig`; the documented v1 `responseFormat.image` shape was refused with a 400). The facade's
  elevation drawing sets the house; a style reference from the builder's public listing images
  (`web/src/data/rendering_refs.json`, copied from `customers/<builder>/rendering_refs.json`; URLs only, never stored
  or republished) sets camera, light and landscaping; plans without their own exterior use the reference for their
  story count. Prompt guardrails: same stories, roof, openings and garage as the drawing (the ground floor's
  left-to-right order comes from `front` in `assets.json`, so a split garage stays split), only the facade's listed
  materials, regional landscaping, a touch of life (person, dog, bike) never on the driveway or over doors and
  windows, no text, logos or cars at the garage. A second Gemini call checks the image against the drawing (stories,
  garage doors, front order, front windows, roof, materials, blocking) and redoes it once on a fail; "Check again" reruns it, e.g. after a facade is
  redrawn. When an approved rendering is better than its drawing, the drawing follows the rendering: a per-plan
  `facade_overrides` entry in the customer catalog, rebuild that plan, sync the facade (style, description,
  materials, quantities) to the database, then check again. Generating needs an Autodesk
  sign-in and stops at 120 a day; 429/500/503 are retried. A key on Google's free tier gets 429 "limit: 0" for image
  models: billing must be on. Archive copies (legacy imports) are rendered like any other plan.
- **Revit (test):** `generator/plat_gen/revit_export.py` turns a plan into Revit building data (walls by centerline,
  doors and windows by host wall, rooms and separation lines, floors, hip roof with front gables, patio roof, facade
  materials with colors read off the approved rendering); `customers/lennar/export_revit.py <code> <facade> [--stretch
  y,d]`. `revit/plat_build.py` builds it in Revit (Dynamo Python node, `revit/Plat - Build Revit model.dyn`; files
  copied to D:\Apps\plat\revit on Fernando's machine). Autodesk's Revit Public MCP has no geometry or code tools; a
  community MCP with `send_code_to_revit` can run the same steps live. See `revit/README.md`.
- **AutoCAD plugin:** AutoCAD 2025/2026, .NET 8 (`plugin/`, not started). WebView2 palette hosts the web app.
  UI-free core library shared with Automation API for AutoCAD (engine 25_x, also .NET 8).
- **Generator:** Python + ezdxf (`generator/plat_gen/`). Plan program (beds, baths, garage, SF, flex, next gen)
  + facade packages -> DXF package (plans per level, one elevation per facade, sheets), CTB and metadata sidecar.
  `layout.py` holds one slicing-tree layout per archetype (A1-A8) and solves the depth so heated area matches
  the program; `plan.py` draws walls, doors, auto windows, fixtures, tags, dims; `elevation.py` builds the front
  elevation from the plan's front openings plus the facade spec (roof form, materials, trim; `accent` takes
  "garage", "wing", a span `[x0, x1]` or `[x0, x1, pitch]` in feet from the left wall of the swing-L drawing, or a
  list of them for several front gables; `step` `[x0, x1, depth]` steps a hip down over the garage end: main hip
  over `[x0, W]`, a lower hip of that depth over `[0, x1]`; `tower` `[x0, x1, rise]` is a flat-topped entry parapet in
  the field material with a trim cap; spans mirror with the swing). `lotplan.py` applies
  a community model to one lot: swing R mirrors the layout (`layout.mirror`, text regenerated, not mirrored),
  the buyer's options switch on, only the chosen facade is drawn, and an A0.1 plot plan (lot, setbacks, driveway,
  walks, street, plot data table) is added. `package.build(model_of=...)` makes a community model. Builder-neutral:
  the builder name and data come from the customer catalog. `customers/lennar/prototype/beckman.py` is the
  hand-built reference for the drawing standard. `takeoff.py` measures quantities from the geometry (base house,
  per-facade cladding and roofing from the elevation areas, per option) into the meta sidecar; prices come from
  `unit_costs` in the database. `audit.py` runs the completeness checks (100 points: drawings 30, standard 25,
  metadata 20, renderings 15, cost 10; bands >=85 complete, 60-84 gaps, <60 incomplete) and the similarity score
  (plan part: footprint, area, program, rooms; exterior part: elevation image correlation, mirror-invariant, and
  materials). A possible duplicate is plan part >= 0.92; a look-alike exterior is elevation >= 0.90; recorded
  revisions are not flagged. `entropy.py` injects legacy defects (old layers, missing facade, blank title fields,
  loose material text, wrong stated area, no sheets/CTB/source) so the audit has something real to find.

## Platform facts the design depends on (do not work around them silently)
- File custom attribute types: string (max 255 chars), date, array (dropdown, max 400 values x 32 chars).
  No numeric type, no multi-select. Large lists are read-only via API.
- Attribute definitions can be created and read via API, per folder only (no project-level read). No edit:
  PATCH/PUT on a definition return 404 (S2). Creating is idempotent by name: a POST with an existing name
  returns 201 and the existing id, so provisioning can always re-run it. Dropdowns carry only stable
  vocabularies; volatile ones (division, collection, facade) are text validated by the app.
  The definition POST docs say 2-legged tokens work too (user context optional, `x-user-id` header).
- API uploads cannot set attributes at creation. If a folder has required attributes, API uploads land in the
  holding area as NON_CONFORMING (not tested yet). Batch-update attributes right after creating the first
  version: it worked 0.3 s after creation, first try (S3). Values carry forward to later versions.
- Folders: `POST /data/v1/projects/{id}/folders` (`folders:autodesk.bim360:Folder`) with the user's 3-legged token
  works. On the community template it created 33 folders plus 29 attribute definitions on two brand-new folders in
  about 27 s, no failures.
- Data Management throttles item creation: after about 130 new items in under three minutes (three parallel lanes),
  `POST .../items` answered 429 `Quota limit exceeded`; a minute later the rest went through. Publishing retries 429 and
  otherwise leaves the file for the next run. Folder contents carry `links.webView.href`, the Forma page of each
  folder and file (stored in `acc_folders.web_url` and `acc_files.web_url`).
- A locked (reserved) file blocks other users from editing its custom attributes.
- The copy endpoint works only within one project. Template -> community copies are download + re-upload.
- Desktop Connector auto-locks only the opened file, not its references.
- AutoCAD 2027 uses .NET 10 and is not binary compatible with 2025/2026. Target 2025/2026 only for now.
- Admin API project-from-template: assign a project admin first or template members are not added;
  there is no job-status endpoint, so poll.
- ACC Locations: max 10,000 nodes and 20 tiers; the API creates Area nodes. One node per lot (Phase > Block > Lot).
  `POST /construction/locations/v2/projects/{id}/trees/default/nodes` with `{parentId, type: "Area", name}` works.
- Assets: a status step set takes its values in the create POST (`values: [{label, color: "adsk-blue-500"}]`); categories
  hang under root id "1"; a status set and custom attributes (`dataType: "text"`, names come back as ca1, ca2 ...) are
  assigned to a category with PUT; assets go in with `POST /construction/assets/v2/projects/{id}/assets:batch-create`.
- Issues: issue types and subtypes cannot be created by API (Issues settings UI). RFIs v3: `dueDate` must be a date-time;
  submitted and open RFIs need `assignedTo`, so samples are drafts; search with `POST .../rfis/v3/projects/{id}/search:rfis`.
- Classifications (CW-CS): `trees:import` takes `importData` as nested `{name, nodeCode, children}`; `:reimport` needs the
  existing nodes' `id`s and the tree's current name (409 otherwise; PATCH renames). The legacy takeoff
  `classification-systems` endpoint answers 409 on a project moved to CW-CS.
- Takeoff: packages and settings (imperial) work by API; `POST takeoff-types` is 404 (types are made in the UI). A type's
  classification is `{structureId, nodeId}` (node id, not code). A content view carries only the sheet number
  (`view.sheetName` "A2.1"), not its title. Sheet scale is set per sheet in the UI.
- Forma Home partner cards are iframes of any https URL (vercel.app works); the page must allow framing by
  `*.autodesk.com`.
- Automation API for AutoCAD: a script passed as a `data:text/plain,` URL reached accoreconsole garbled (no command ran,
  or it stalled at the first prompt), so the script is a file the work item downloads (storage bucket, deleted after).
  Answers go through LISP (`(command "_.SAVEAS" "2018" (strcat (getvar "DWGPREFIX") "result.dwg"))`); set OSMODE 0 and
  ZOOM E before crossing selections. A missing result shows as `failedInstructions` with "Non-optional output ... is
  missing" in the report. A new version may change the file extension (.dxf -> .dwg) on the same item.
- Issue webhooks: system `autodesk.construction.issues`, events `issue.created|updated|deleted|restored-1.0`, scope
  `{project: <bare GUID>}`, same signing secret as the Data Management hooks. Forma has no RFI webhook events.
- Webhooks: a `dm.version.added` hook on Project Files covers every subfolder; events came in about 6 s after a version,
  signed with `x-adsk-signature: sha1hash=<HMAC-SHA1 of the body>`, payload with `lineageUrn`, `source` (version URN),
  `version` and the version's custom attributes.

## Drawing standard (what the generator writes and the checker enforces)
- Units inches (`INSUNITS=1`). One text style `PLAN-TEXT` (arial.ttf, width 0.9 set on every TEXT/ATTRIB,
  since entities carry their own width factor), three model heights at 1/4" = 1'-0": 4.5, 6, 9.
- Layouts: `A1.0 Floor Plan`, `A2.n Elevation - Facade <label>`; lot plans add `A0.1 Plot Plan` (1/8" = 1'-0",
  model space x 600 ft, layers `C-PROP`, `C-PROP-SETB`, `C-ROAD`, `C-ROAD-CNTR`, `C-WALK`, `C-ANNO`, `A-FOOT`,
  dimstyle `PLOT-DIM`) and keep only `A2.1` for the chosen facade. Title block block `TB_ARCH_D` with attributes
  DIVISION, COLLECTION, PLAN_NAME, PLAN_CODE, FACADE, SWING, REVISION, DATE, COMMUNITY, LOT, SCALE, SHEET_TITLE,
  SHEET (COMMUNITY and LOT are "-" on templates).
- File names: template `<code>_<Name>_L.dxf` (in Forma `.dwg` once cloud AutoCAD has saved it); community model `<community code>_<code>_<Name>.dxf`; lot plan
  `P<phase>-<block>-<lot>_<code>_<Name>_<facade>_<swing>.dxf` with `_plot-plan.pdf` and `_permit-set.pdf`.
- Rooms: `ROOM_TAG` block (NAME, SIZE, AREA) plus a closed polyline on `A-AREA` (no-plot) with XDATA app
  `PLANLIB`: [zone id, zone type, area]. Room areas must sum to heated SF.
- Materials: keynotes. Multileader style `MATL`, block content `MATL_TAG` with attributes CODE (shown) and DESC
  (invisible, read by the app); each elevation also has a CODE/description legend. Codes come from the
  `materials` table. Facade content lives on `FAC-<label>-ELEV|MATL|ANNO`. Options on `OPT-<code>`.
- Facade labels stay in each builder's native scheme (P/Q/S, D/E/AI, A/B/C); the app normalizes them to a style.
- Presentation: lineweights are set per layer; layouts plot with `PLAT-MONO.ctb` (all colors black except gray
  ACIs 8, 9, 250-254), written next to each DXF. House style is preset C "Technical" (light gray poche, light
  material hatching); `beckman.py --style A|B` gives the Linework and Tonal variants.

## Repo layout
- `db/` builder-neutral SQL, run in order: `001_schema.sql`, `002_vector_search.sql` (optional pgvector),
  `003_attribute_map.sql`, `004_library_view.sql` (web read model), `005_rls.sql` (row level security),
  `006_app.sql` (app areas, see Architecture), `007_renderings.sql`, `008_forma.sql` (Forma links: `acc_folders`,
  `acc_files` columns, `forma_record()`, `v_forma`, new attributes), `009_onboarding.sql` (community onboarding), `010_community_files.sql` (community Forma links), `011_takeoff.sql` (takeoff file role, `v_forma` folder), `012_plan_intake.sql` (`plan_add()`, `v_library` assets), `013_build.sql` (community site plan, lot sale `lot_sell()`, Forma Build ids `build_record()`, `field_items` and `field_record()`, `v_community_health`), `014_forma_takeoff.sql` (measured quantities: `takeoff_record()`, `v_takeoff`), `015_forma_sync.sql` (DWG conversion and new versions from Forma: `service_tokens`, `forma_converted()`, `forma_version_record()`; `webhook_events` is in 001), `016_takeoff_sync.sql` (takeoff workbooks edited in Forma: `takeoff_workbook_record()`, `v_forma.cost_update`).
  Then a customer seed. Supabase project `plat` (ref
  `nunifwhnaadjiqrrjbxr`) has 001, 003-016 and the full Lennar data (seed, legacy, Grand Magnolia, directory,
  costs, health, activity). `examples.sql` has
  search/staleness/duplicate queries and a self-test that rolls back (it uses the Lennar demo seed).
  `snapshot.sh` exports `v_library`, `v_communities` and `v_activity` to the web app's bundled snapshots.
- `acc/attribute_definitions.json` POST payloads for the 22 ACC custom attributes (+ `appliesTo` per attribute: template,
  community_model, lot_plan, rendering); `acc/folder_structure.json` the community project folder tree;
  `acc/library_structure.json` the plan library project tree. `make_seed.py` copies all three into `web/src/data/`.
- `generator/plat_gen/` the generator (see Architecture); `generator/archetypes/` archetype spec notes (A1).
- `customers/lennar/` Lennar demo dataset: `catalog.json` (22 public plan names and specs + facade packages per
  division; a plan's `facade_overrides` changes a division facade for that plan only, e.g. Atlanta D and E, Blackburn E,
  Blackburn AI, Brenham II Q, Denali D, E and AI, Harmony D, Jefferson E, Liberation E, Newlin Q and Oxford Q redrawn to match their approved
  renderings), `build_catalog.py` (generates every plan into `library/<code>_<Name>/`, renders sheets PDF and web
  images, updates `web/public/library/` and `assets.json`; only the `*.meta.json` sidecars are committed),
  `seed.sql`, `materials.json`, `fixtures/beckman/` (hand-built reference package), `prototype/` (scripts that
  built it), `make_seed.py` (regenerates `seed.sql` from Beckman + all sidecars, `db/003_attribute_map.sql` and
  `acc/attribute_definitions.json`) and `legacy.sql` (adds the three archive copies Hartwell, Wexford and Ashby to a
  database seeded before they existed; a fresh `seed.sql` already has them).
  `communities/grand-magnolia.json` is the sample community (4 models, 9 sold lots on two
  fictional streets, plus open homesites in Phase 2 blocks C and D; `site` blocks drive the lot sale); `build_community.py` generates its models and lot plans into `communities/<slug>/`, PDFs,
  `web/public/communities/<slug>/`, `web/src/data/community_sample.json` and `communities/<slug>.sql` (upserts for
  community, community_models, lots, lot_plans and their generate_lot_plan jobs).
  `build_directory.py` turns `communities/listing_urls.txt` (public listing URLs) into `communities/directory.json`
  and `directory.sql` (59 communities in 5 states and the plans offered in each). `build_app_data.py` writes
  `costs.sql` (cost items, `unit_costs.json` simulated Houston prices with division factors, quantities),
  `health.sql` (audit run: checks, similarity, findings) and `activity.sql` (Home feed history).
  Rebuild order: `build_catalog.py`, `make_seed.py`, `build_community.py`, `build_directory.py`,
  `build_app_data.py`. Fresh load order: `db/001`, `003`, `004`, `005`, `006`, `007`, `008`, `009`, `010`, `011`, `012`, `013`, `014`, `015`, `016`, `seed.sql`,
  `communities/grand-magnolia.sql`, `communities/directory.sql`, `costs.sql`, `health.sql`, `activity.sql`,
  `samples_takeoff.sql` (generated quantities of the sample plans once added; `make_samples.py --sql-only`), then
  `db/snapshot.sh`. All of them are idempotent and can be re-run.
- `spikes/` Phase 0 work. Start with `SPIKES.md`; record outcomes in `SPIKE_RESULTS.md`.
- `web/` Next.js app: Home (`/`), How it works (`/how-it-works`), Plan Library (`/plans`, `/plans/new`, `/plans/<code>`, `/plans/review`, `/plans/renderings`), Communities
  (`/communities`, `/communities/<slug>`, `/communities/new`), Forma setup (`/admin`), the Forma Home card
  (`/cards/community/<slug>`, no site header). Shared UI bits in `src/app/ui.tsx`, data access
  and search in `src/lib/library.ts`.

## Conventions
- TypeScript (Node 20+, native fetch) for spikes and web; C# for the plugin; Python for the generator.
- No customer names in builder-neutral code, schema, or UI copy. Customer data belongs in `customers/`.
- Secrets only in `.env` (see `.env.example`); never commit them. Never log tokens.
- ACC project IDs: Data Management uses `b.<guid>`; Docs/Admin/Locations APIs use the bare GUID.
- Every write to ACC is idempotent where possible and logged to the `jobs` table once the DB is wired in.
- When an API behaves differently from this brief, update this file and `SPIKE_RESULTS.md` in the same change.
