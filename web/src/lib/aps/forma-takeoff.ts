// Forma Takeoff for the plan library (showcase). Plat publishes its cost items as a classification tree ("Plat cost
// items") in the plan library project and creates one takeoff package per plan; an estimator adds the plan's sheets,
// makes takeoff types classified with those cost item codes and measures. Reading the package back turns the takeoff
// items into the plan's quantities: the cost item from the type's classification, the facade from the sheet the item
// was measured on ("Elevation - Facade P"), an option from a type named after it (OPT-...), the rest the base house.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS payloads are read loosely on purpose */
import "server-only";
import { getTemplateFresh } from "@/lib/library";
import { bare, type Client, enc, run } from "./checks";
import { rpc, serviceRows } from "./db";

const TREE = "Plat cost items";
const CLS = (p: string) => `/construction/classifications/v1/projects/${bare(p)}`;
const TK = (p: string) => `/construction/takeoff/v1/projects/${bare(p)}`;
const CATEGORIES = ["structure", "envelope", "openings", "interiors", "systems", "sitework"];

type CostItem = { code: string; description: string; unit: string; category: string; sort: number };

/** The plan library project (where the plan drawings are published). */
export async function libraryProject() {
  const [r] = await serviceRows<{ hub_id: string; project_id: string }>(
    "acc_files?select=hub_id,project_id&role=eq.plan_dwg&template_id=not.is.null&limit=1");
  if (!r) throw new Error("The plan library isn't published to Forma yet (Forma setup, step 7).");
  return r;
}

const all = async (c: Client, path: string): Promise<any[]> => {
  const out: any[] = [];
  for (let offset = 0; offset < 20000; offset += 200) {
    const j: any = await c.must("GET", `${path}${path.includes("?") ? "&" : "?"}limit=200&offset=${offset}`);
    const rows = j.results ?? [];
    out.push(...rows);
    if (rows.length < 200) break;
  }
  return out;
};

/** Publishes (or refreshes) the cost item tree; existing nodes keep their ids. */
async function publishCostItems(c: Client, project: string) {
  const items = await serviceRows<CostItem>("cost_items?select=code,description,unit,category,sort&order=sort");
  const trees = await all(c, `${CLS(project)}/trees`);
  const tree = trees.find((t) => t.name === TREE);
  const idOf: Record<string, string> = {};
  if (tree) for (const n of await all(c, `${CLS(project)}/trees/${tree.id}/versions/tip/nodes`)) if (n.nodeCode) idOf[n.nodeCode] = n.id;
  const node = (code: string, name: string, children?: any[]) => ({ ...(idOf[code] ? { id: idOf[code] } : {}), name, nodeCode: code, ...(children ? { children } : {}) });
  const cats = [...new Set(items.map((i) => i.category))].sort((a, b) => CATEGORIES.indexOf(a) - CATEGORIES.indexOf(b));
  const importData = cats.map((cat) => node(cat.toUpperCase(), cat[0].toUpperCase() + cat.slice(1),
    items.filter((i) => i.category === cat).map((i) => node(i.code, `${i.description} (${i.unit})`))));
  const r = tree
    ? await c.must("POST", `${CLS(project)}/trees/${tree.id}:reimport`, { name: TREE, importData })
    : await c.must("POST", `${CLS(project)}/trees:import`, { name: TREE, importData });
  return { id: String(r.id ?? tree?.id), items: items.length };
}

/** Sets a plan up in Forma Takeoff: the cost item classification and the plan's takeoff package. */
export function setupTakeoff(token: string, code: string, by: string) {
  return run("takeoff-setup", token, { code }, async (c) => {
    const t = await getTemplateFresh(code);
    if (!t) throw new Error(`Plan ${code} is not in the library.`);
    const { project_id: project } = await libraryProject();
    const tree = await publishCostItems(c, project);
    const name = `${t.plan_code} ${t.plan_name}`;
    const packages = await all(c, `${TK(project)}/packages`);
    const pkg = packages.find((p) => p.name === name)
      ?? await c.must("POST", `${TK(project)}/packages`, { name, description: `Quantity takeoff for plan ${name} (Plat)` });
    await rpc("takeoff_record", { plan_code: code, by, takeoff: {
      project, package_id: pkg.id, package_name: name, classification: tree.id,
      url: `https://acc.autodesk.com/takeoff/packages/projects/${bare(project)}`, set_up_at: new Date().toISOString(),
    } });
    return { package: name, classification: `${TREE}, ${tree.items} cost items` };
  });
}

/** The cost item a takeoff type stands for: the node its primary quantity is classified with (Forma Classifications:
 * structureId + nodeId, looked up in the tree), a legacy classification code, else a code in its name. */
function costItemOf(type: any, codes: Set<string>, nodeCode: Map<string, string>): string | null {
  for (const cl of type.primaryQuantityDefinition?.classifications ?? []) {
    const code = nodeCode.get(String(cl.nodeId));
    if (code && codes.has(code)) return code;
  }
  const seen: string[] = [];
  const walk = (v: any) => {
    if (typeof v === "string") seen.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(type.primaryQuantityDefinition ?? {});
  walk(type.classifications ?? type.classification ?? []);
  for (const s of seen) if (codes.has(s)) return s;
  const name = String(type.name ?? "").toUpperCase();
  for (const code of codes) if (name.startsWith(code) || name.includes(`(${code})`)) return code;
  return null;
}

/** Reads the plan's package back from Forma Takeoff into its quantities. */
export function readTakeoff(token: string, code: string, by: string) {
  return run("takeoff-read", token, { code }, async (c) => {
    const [row] = await serviceRows<{ takeoff: Record<string, any> }>(`templates?select=takeoff&plan_code=eq.${enc(code)}`);
    const tk = row?.takeoff ?? {};
    if (!tk.package_id) throw new Error("Set the plan up in Forma Takeoff first.");
    const project = tk.project as string;
    const codes = new Set((await serviceRows<CostItem>("cost_items?select=code")).map((x) => x.code));
    const types = await all(c, `${TK(project)}/packages/${tk.package_id}/takeoff-types`);
    const items = await all(c, `${TK(project)}/packages/${tk.package_id}/takeoff-items`);
    const views = await all(c, `${TK(project)}/content-views`).catch(() => []);
    // classification node ids -> cost item codes, for every tree the types use
    const nodeCode = new Map<string, string>();
    const structures = new Set<string>(types.flatMap((t: any) => (t.primaryQuantityDefinition?.classifications ?? []).map((x: any) => String(x.structureId))));
    for (const sid of structures) {
      for (const n of await all(c, `${CLS(project)}/trees/${sid}/versions/tip/nodes`).catch(() => [])) if (n.nodeCode) nodeCode.set(String(n.id), n.nodeCode);
    }
    // sheet of each takeoff item -> facade: a content view carries only the sheet number ("A2.1"); the plan's facades
    // know their layout ("A2.1 Elevation - Facade P"), per the drawing standard
    const sheetOf = new Map(views.map((v: any) => [String(v.id), String(v.view?.sheetName ?? v.name ?? v.title ?? "")]));
    const facades = await serviceRows<{ label: string; layout_name: string | null }>(
      `facades?select=label,layout_name,templates!inner(plan_code)&templates.plan_code=eq.${enc(code)}`);
    const facadeOf = (sheet: string) =>
      facades.find((f) => f.layout_name && (f.layout_name === sheet || f.layout_name.startsWith(`${sheet} `)))?.label
      ?? sheet.match(/Facade ([A-Z]{1,3})\b/)?.[1] ?? "";
    const byType = new Map(types.map((t: any) => [String(t.id), t]));
    // facade = measured on that facade's elevation sheet, which shows the front only (scope "front")
    const sums = new Map<string, { item: string; facade: string; option: string; qty: number; scope: "all" | "front" }>();
    const unclassified: string[] = [];
    for (const it of items) {
      const type = byType.get(String(it.takeoffTypeId));
      const item = type ? costItemOf(type, codes, nodeCode) : null;
      if (!item) { unclassified.push(type?.name ?? "unknown type"); continue; }
      const qty = Number(it.primaryQuantity?.quantity ?? it.quantity ?? 0);
      if (!qty) continue;
      const facade = facadeOf(sheetOf.get(String(it.contentView?.id ?? it.contentViewId)) ?? "");
      const option = String(type.name ?? "").match(/\b(OPT-[A-Z0-9-]+)/i)?.[1]?.toUpperCase() ?? "";
      const key = `${item}|${facade}|${option}`;
      const s = sums.get(key) ?? { item, facade, option, qty: 0, scope: facade ? "front" as const : "all" as const };
      s.qty += qty;
      sums.set(key, s);
    }
    const rows = [...sums.values()];
    const r = await rpc<{ rows: number; restored: number; skipped: { item: string; facade: string | null; why: string }[] }>(
      "takeoff_record", {
        plan_code: code, by, rows, takeoff: { items: items.length, types: types.length, read_at: new Date().toISOString() },
      });
    return { types: types.length, items: items.length, lines: r.rows, restored: r.restored,
      unclassified: [...new Set(unclassified)].slice(0, 10),
      skipped: (r.skipped ?? []).map((s) => `${s.item}${s.facade ? ` (Facade ${s.facade})` : ""}: ${s.why}`) };
  });
}
