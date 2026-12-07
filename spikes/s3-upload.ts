// S3. Upload and write attributes: upload the Beckman DXF as a new item, write its custom attributes right away,
// read them back, upload a second version and check whether the values carry forward.
// Usage: npm run s3 [-- --folder <folder urn>] [--file <path>]
//   Run it once on TEMPLATE_TEST_FOLDER_URN, then again with --folder pointing at a folder where you've marked an
//   attribute as required in the ACC UI, to see the holding-area behavior.
import { readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import { ROOT, api, arg, bare, enc, loadEnv, must, need, saveRun, sleep } from "./lib/aps.ts";

loadEnv();
const dmProject = need("TEMPLATE_PROJECT_ID"); // b.<guid>
const docsProject = bare(dmProject);
const folder = arg("folder") ?? need("TEMPLATE_TEST_FOLDER_URN");
const file = arg("file") ?? join(ROOT, "customers/lennar/fixtures/beckman/1318_Beckman_L.dxf");
const meta = JSON.parse(readFileSync(join(ROOT, "customers/lennar/fixtures/beckman/1318_Beckman_L.meta.json"), "utf8"));
const name = basename(file);
const JSONAPI = "application/vnd.api+json";
const ext = (type: string) => ({ type, version: "1.0" });

// Template-level values (Swing, Facade, Source*, Lot belong to community models and lot plans)
const values: Record<string, string> = {
  "Plan Code": meta.plan_code, "Plan Name": meta.plan_name, Division: meta.division, Collection: meta.collection,
  Archetype: meta.archetype, Status: "Draft", "Product Type": "Single-family", Stories: String(meta.stories),
  Beds: String(meta.beds), Baths: String(meta.baths_full + 0.5 * meta.baths_half), Garage: `${meta.garage.bays}-car`,
  "Heated SF": String(meta.heated_sf), "Min Lot Width": String(meta.min_lot_width_ft),
};

async function uploadObject(): Promise<string> {
  const t0 = Date.now();
  const storage = await must("POST", `/data/v1/projects/${enc(dmProject)}/storage`, {
    jsonapi: { version: "1.0" },
    data: { type: "objects", attributes: { name }, relationships: { target: { data: { type: "folders", id: folder } } } },
  }, JSONAPI);
  const urn: string = storage.data.id; // urn:adsk.objects:os.object:wip.dm.prod/<key>
  const [bucket, key] = urn.split("os.object:")[1].split(/\/(.+)/);
  const s3 = await must("GET", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload?minutesExpiration=30`);
  const put = await fetch(s3.urls[0], { method: "PUT", body: readFileSync(file) });
  console.log(`  ${put.ok ? "ok " : "ERR"} ${put.status} PUT signed S3 url (${statSync(file).size} bytes)`);
  if (!put.ok) throw new Error(`S3 PUT failed: ${put.status}`);
  await must("POST", `/oss/v2/buckets/${bucket}/objects/${enc(key)}/signeds3upload`, { uploadKey: s3.uploadKey });
  console.log(`  object stored in ${Date.now() - t0} ms`);
  return urn;
}

async function findItem(): Promise<string | undefined> {
  const j = await must("GET", `/data/v1/projects/${enc(dmProject)}/folders/${enc(folder)}/contents?filter[type]=items`);
  return (j.data ?? []).find((i: any) => i.attributes.displayName === name)?.id;
}

async function newVersion(storageUrn: string): Promise<{ item: string; version: string }> {
  const existing = await findItem();
  if (existing) {
    const v = await must("POST", `/data/v1/projects/${enc(dmProject)}/versions`, {
      jsonapi: { version: "1.0" },
      data: {
        type: "versions", attributes: { name, extension: ext("versions:autodesk.bim360:File") },
        relationships: { item: { data: { type: "items", id: existing } }, storage: { data: { type: "objects", id: storageUrn } } },
      },
    }, JSONAPI);
    return { item: existing, version: v.data.id };
  }
  const r = await must("POST", `/data/v1/projects/${enc(dmProject)}/items`, {
    jsonapi: { version: "1.0" },
    data: {
      type: "items", attributes: { displayName: name, extension: ext("items:autodesk.bim360:File") },
      relationships: { tip: { data: { type: "versions", id: "1" } }, parent: { data: { type: "folders", id: folder } } },
    },
    included: [{
      type: "versions", id: "1", attributes: { name, extension: ext("versions:autodesk.bim360:File") },
      relationships: { storage: { data: { type: "objects", id: storageUrn } } },
    }],
  }, JSONAPI);
  return { item: r.data.id, version: r.included[0].id };
}

async function definitions(): Promise<Record<string, number>> {
  const j = await must("GET", `/bim360/docs/v1/projects/${docsProject}/folders/${enc(folder)}/custom-attribute-definitions?limit=200`);
  return Object.fromEntries((j.results ?? []).map((d: any) => [d.name, d.id]));
}

async function writeAttrs(version: string, ids: Record<string, number>) {
  const body = Object.entries(values).filter(([n]) => ids[n]).map(([n, value]) => ({ id: ids[n], value }));
  const path = `/bim360/docs/v1/projects/${docsProject}/versions/${enc(version)}/custom-attributes:batch-update`;
  const t0 = Date.now();
  for (let attempt = 1; attempt <= 8; attempt++) { // a fresh version may not be visible to Docs yet
    const r = await api("POST", path, body);
    if (r.ok) return { attempts: attempt, msAfterVersion: Date.now() - t0, written: body.length };
    if (![404, 409, 423, 429].includes(r.status) && r.status < 500) return { attempts: attempt, failed: r.status, response: r.json };
    await sleep(Math.min(1000 * 2 ** (attempt - 1), 15000));
  }
  return { attempts: 8, failed: "gave up" };
}

async function readAttrs(version: string) {
  const j = await must("POST", `/bim360/docs/v1/projects/${docsProject}/versions:batch-get`, { urns: [version] });
  const res = j.results?.[0] ?? {};
  const got = Object.fromEntries((res.customAttributes ?? []).map((a: any) => [a.name, a.value]));
  const mismatches = Object.entries(values).filter(([n, v]) => got[n] !== v).map(([n, v]) => ({ name: n, sent: v, got: got[n] }));
  return { got, mismatches, approvalStatus: res.approvalStatus, versionName: res.name };
}

console.log(`\nFolder ${folder}\nFile ${file}`);
const ids = await definitions();
console.log(`  ${Object.keys(ids).length} attribute definitions visible on the folder`);

console.log("\nVersion 1: upload, then write attributes immediately");
const v1 = await newVersion(await uploadObject());
const write1 = await writeAttrs(v1.version, ids);
const read1 = await readAttrs(v1.version);
const item = await must("GET", `/data/v1/projects/${enc(dmProject)}/items/${enc(v1.item)}`);
const parent = item.data.relationships?.parent?.data?.id;

console.log("\nVersion 2: upload again without writing attributes");
const v2 = await newVersion(await uploadObject());
await sleep(3000);
const read2 = await readAttrs(v2.version);

const summary = {
  folder, item: v1.item, landedIn: parent, landedInRequestedFolder: parent === folder,
  v1: { version: v1.version, write: write1, mismatches: read1.mismatches },
  v2: { version: v2.version, carriedForward: read2.mismatches.length === 0, mismatches: read2.mismatches },
};
console.log(`\nAttributes written on v1: ${JSON.stringify(write1)}`);
console.log(`v1 read-back mismatches: ${read1.mismatches.length}; v2 carried forward: ${summary.v2.carriedForward}`);
console.log(`Item parent folder is the requested folder: ${summary.landedInRequestedFolder} (false suggests the holding area)`);
saveRun("s3", summary);
