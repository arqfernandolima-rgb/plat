// S2. Attribute bootstrap: create the 18 custom attribute definitions on the template test folder, read them
// back, then probe the edge cases (duplicate name, editing a definition).
// Usage: npm run s2 [-- --folder <folder urn>]   (defaults to TEMPLATE_TEST_FOLDER_URN)
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { ROOT, api, arg, bare, enc, loadEnv, must, need, saveOut, saveRun } from "./lib/aps.ts";

loadEnv();
const project = bare(need("TEMPLATE_PROJECT_ID"));
const folder = arg("folder") ?? need("TEMPLATE_TEST_FOLDER_URN");
const defsPath = `/bim360/docs/v1/projects/${project}/folders/${enc(folder)}/custom-attribute-definitions`;
const wanted: { name: string; type: string; arrayValues?: string[] }[] =
  JSON.parse(readFileSync(join(ROOT, "acc/attribute_definitions.json"), "utf8")).definitions;

async function listDefs(): Promise<any[]> {
  const out: any[] = [];
  for (let offset = 0; ; offset += 200) {
    const j = await must("GET", `${defsPath}?limit=200&offset=${offset}`);
    const page = j.results ?? [];
    out.push(...page);
    if (page.length < 200) return out;
  }
}

console.log(`\nExisting definitions on ${folder}:`);
const before = await listDefs();
console.log(`  ${before.length} found`);

const created: Record<string, unknown>[] = [];
for (const d of wanted) {
  if (before.some((b) => b.name === d.name)) {
    console.log(`  skip "${d.name}" (exists)`);
    continue;
  }
  const r = await api("POST", defsPath, d);
  created.push({ name: d.name, status: r.status, id: r.json?.id, response: r.ok ? undefined : r.json });
}

const after = await listDefs();
const ids = Object.fromEntries(after.map((a) => [a.name, { id: a.id, type: a.type, arrayValues: a.arrayValues }]));
const missing = wanted.filter((d) => !ids[d.name]).map((d) => d.name);
const shapeOk = wanted.filter((d) => d.type === "array")
  .every((d) => JSON.stringify(ids[d.name]?.arrayValues ?? []) === JSON.stringify(d.arrayValues));
saveOut("attribute-ids.json", { folder, ids });
console.log(`\n${after.length} definitions on the folder; missing: ${missing.length ? missing.join(", ") : "none"}`);
console.log(`Dropdown values read back exactly as sent: ${shapeOk}`);

// Edge case 1: duplicate name
console.log("\nDuplicate name test:");
const dup = await api("POST", defsPath, wanted[0]);
// Edge case 2: editing a dropdown (no documented endpoint; try the obvious ones and record what comes back)
console.log("\nEdit attempts on the Status dropdown:");
const status = ids["Status"];
const newValues = [...(status?.arrayValues ?? []), "Archived"];
const tries = status ? [
  await api("PATCH", `${defsPath}/${status.id}`, { arrayValues: newValues }),
  await api("PUT", `${defsPath}/${status.id}`, { name: "Status", type: "array", arrayValues: newValues }),
  await api("PATCH", `/bim360/docs/v1/projects/${project}/custom-attribute-definitions/${status.id}`, { arrayValues: newValues }),
] : [];
// Edge case 3: is there a project-level read?
console.log("\nProject-level read:");
const projectLevel = await api("GET", `/bim360/docs/v1/projects/${project}/custom-attribute-definitions`);
// Edge case 4: are definitions visible from a subfolder? (inheritance)
const sub = await must("GET", `/data/v1/projects/${enc(need("TEMPLATE_PROJECT_ID"))}/folders/${enc(folder)}/contents?filter[type]=folders`);
let subfolder: unknown = "no subfolder to test";
if (sub.data?.length) {
  const s = await api("GET", `/bim360/docs/v1/projects/${project}/folders/${enc(sub.data[0].id)}/custom-attribute-definitions`);
  subfolder = { folder: sub.data[0].attributes.displayName, status: s.status, count: s.json?.results?.length };
}

saveRun("s2", {
  folder, existingBefore: before.length, created, total: after.length, missing, dropdownShapeRoundTrips: shapeOk,
  duplicateName: { status: dup.status, response: dup.json },
  editAttempts: tries.map((t) => ({ status: t.status, response: t.json })),
  projectLevelRead: { status: projectLevel.status, count: projectLevel.json?.results?.length },
  subfolderInheritance: subfolder,
});
