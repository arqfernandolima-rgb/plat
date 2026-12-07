// S1. Auth and discovery: sign in (3-legged), list hubs and projects, then the template project's folders.
// Usage: npm run s1 [-- --match <text in project name>]
import { all, arg, bare, enc, loadEnv, must, saveRun, token } from "./lib/aps.ts";

loadEnv();
const match = (arg("match") ?? "").toLowerCase();
await token();

const hubs = await all("/project/v1/hubs");
console.log(`\nHubs (${hubs.length}):`);
for (const h of hubs) console.log(`  ${h.attributes.name}  ${h.id}  region=${h.attributes.region ?? "?"}`);

const found: Record<string, unknown>[] = [];
for (const h of hubs) {
  const projects = await all(`/project/v1/hubs/${enc(h.id)}/projects`);
  const shown = projects.filter((p) => !match || p.attributes.name.toLowerCase().includes(match));
  console.log(`\nProjects in ${h.attributes.name} (${shown.length} of ${projects.length}${match ? `, matching "${match}"` : ""}):`);
  for (const p of shown.slice(0, 60)) {
    console.log(`  ${p.attributes.name}  ${p.id}`);
    found.push({ hub: h.id, name: p.attributes.name, id: p.id });
  }
}

const tpl = process.env.TEMPLATE_PROJECT_ID;
const hub = process.env.APS_HUB_ID || (hubs.length === 1 ? hubs[0].id : undefined);
if (tpl && hub) {
  console.log(`\nFolders in the template project ${tpl}:`);
  const top = await all(`/project/v1/hubs/${enc(hub)}/projects/${enc(tpl)}/topFolders`);
  for (const f of top) {
    console.log(`  ${f.attributes.displayName}  ${f.id}`);
    if (f.attributes.displayName !== "Project Files") continue;
    const kids = await must("GET", `/data/v1/projects/${enc(tpl)}/folders/${enc(f.id)}/contents?filter[type]=folders`);
    for (const k of kids.data ?? []) console.log(`    ${k.attributes.displayName}  ${k.id}`);
  }
} else {
  console.log("\nSet APS_HUB_ID and TEMPLATE_PROJECT_ID in .env and run S1 again to list the template project's folders.");
}

console.log(`\n.env hints:\n  APS_HUB_ID=${hub ?? "<b.hub id from above>"}\n  APS_ACCOUNT_ID=${hub ? bare(hub) : "<hub id without b.>"}`);
console.log("  TEMPLATE_PROJECT_ID=<b. id of the template project>\n  TEMPLATE_TEST_FOLDER_URN=<urn of a throwaway folder in it>");
console.log("  COMMUNITY_TEST_PROJECT_ID=<b. id of a test community project>");
saveRun("s1", { hubs: hubs.map((h) => ({ id: h.id, name: h.attributes.name })), projects: found });
