# Phase 0 results

| Spike | Question | Result | Evidence / notes | Fallback taken |
| --- | --- | --- | --- | --- |
| S1 | 3LO login + discovery works from a local script | Pass (2026-12-07), run from the web app | The local-script sign-in hit Autodesk's generic "Request error" page with the localhost callback (cause not isolated; VPN suspected). Sign-in moved to `/api/auth/*` on Vercel and works. `/authorize` lists `state` as required. Hubs: TS Construction (US), TS - FSL Hub (CAN), plus two Fusion team hubs (`a.` ids, skipped). 63 projects in the ACC hubs. | Checks run from `/admin` instead of laptop scripts |
| S2 | 18 definitions created; `arrayValues` shape confirmed; definitions editable? | Pass (2026-12-07) | 18 created on `Plat - FL - Sample Project - Lot 123` / `01 - data`, ids 13848019-13848036. Dropdown values read back exactly as sent. A POST with an existing name returns 201 and the existing definition's id (idempotent by name). PATCH and PUT on a definition: 404 (no edit endpoint). Project-level `GET .../custom-attribute-definitions`: 404 (definitions are per folder). | None needed; provisioning can always re-run the 18 POSTs |
| S3 | Upload + immediate attribute write; values carry to v2; required-attribute holding area | Pass; holding-area test pending | Beckman DXF uploaded as a new item in the requested folder. Attribute batch-update succeeded on the first try 0.3 s after the version was created (13 values). Read-back: 0 mismatches. A second version uploaded without writing attributes kept all 13 values (values carry forward). Required-attribute folder not tested yet. | |
| L1 | Publish the whole template library into one ACC project: folders, definitions, uploads with attributes, links | Pass (2026-12-08), `/admin` step 7 | "Plat - Plan Library" (b.9d1e0a30-e47b-421b-affb-ef962e741de4, the old Lot 123 test project, renamed): 59 folders created, 18 definitions on each of 01 - Templates, 90 - Legacy Imports and 99 - Retired, 150 files (72 drawings, sheets and plot styles, 76 renderings, CTB and Materials.csv) with attributes, 0 read-back mismatches. Run 1 uploaded 131 files in 172 s with 3 lanes, then `POST /data/v1/projects/{id}/items` answered 429 `Quota limit exceeded` for the last 19; run 2 a minute later uploaded those 19 in 46 s. A dry run after that found all 150 in place with correct attributes and nothing to version. Folder contents return `links.webView.href` for folders and items (`https://acc.autodesk.com/docs/files/projects/<guid>?folderUrn=...&entityId=<lineage urn>`), which opens the file in the Docs viewer. | Item and version POSTs retry 429 after 10, 20 and 30 s inside the time box |
| S4 | API can lock (not only unlock); blocked attribute write error | | | |
| S5 | Which events fire, including for attribute edits in the ACC UI | | | |
| S6 | Template -> community copy by stream; timing | | | |
| S7 | Project from template: what carries over (folders, attributes, members) | | | |
| S8 | Phase > Block > Lot location tree via API | | | |
| P1 | WebView2 in AutoCAD with Autodesk sign-in / SSO | | | |
| P2 | Desktop Connector local path from item ID | | | |
| R1 | Image model bake-off (3 providers x 3 facades) | | | |
| R2 | Forma Board AI rendering API exists | | | |
