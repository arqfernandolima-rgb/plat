// Selling a lot (showcase): the lot plan comes from the generator (web/api/lotplan.py), its files go to Plat's storage
// and to the lot's folder in the community's Forma project (04 - Lots / Phase / Block / Lot), with custom attributes.
// Forma Build (location, home asset) is lib/aps/build.ts. Each step reads the community back and can run again.
/* eslint-disable @typescript-eslint/no-explicit-any -- APS payloads are read loosely on purpose */
import "server-only";
import { createHash } from "node:crypto";
import { getTemplateFresh, type Community, type OpenLot } from "@/lib/library";
import { enc, listDefs, run } from "./checks";
import { rpc, serviceRows, storeFile } from "./db";
import { asDwg, toDwg } from "./dwg";
import { listFolder, uploadBytes, writeAttributes } from "./files";
import { childFolders, createFolder } from "./provision";

export type CommunityRecord = {
  id: string; slug: string; name: string; code: string | null; acc_hub_id: string | null; acc_project_id: string | null;
  timezone: string | null; site: NonNullable<Community["site"]>; build: Record<string, any>;
  divisions: { code: string; name: string };
};
export type Sale = { phase: string; block: string; lot: string; plan_code: string; facade: string; swing: "L" | "R"; options: string[] };
export type LotFile = { name: string; kind: "dxf" | "plot_plan" | "plot_png" | "permit_set"; url: string; bytes: number };

export const lotKey = (s: { phase: string; block: string; lot: string }) => `P${s.phase}-${s.block}-${s.lot}`;
const LOT_SUBFOLDERS = ["Plot Plan", "Permit Set", "Engineering", "Selections"];

export async function communityRecord(slug: string): Promise<CommunityRecord> {
  const [c] = await serviceRows<CommunityRecord>(
    `communities?select=id,slug,name,code,acc_hub_id,acc_project_id,timezone,site,build,divisions(code,name)&slug=eq.${enc(slug)}`);
  if (!c) throw new Error("No such community.");
  return c;
}

/** The community as the pages see it (sold lots, open lots, models), uncached. */
export async function communityDoc(slug: string): Promise<Community> {
  const [r] = await serviceRows<{ doc: Community }>(`v_communities?select=doc&slug=eq.${enc(slug)}`);
  if (!r) throw new Error("No such community.");
  return r.doc;
}

const today = (tz: string | null) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: tz || "America/Chicago", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());

/** Checks the sale against the community (open lot, model, facade, options, lot width). Returns the open lot. */
export function checkSale(doc: Community, sale: Sale): OpenLot {
  const open = (doc.open_lots ?? []).find((l) => l.phase === sale.phase && l.block === sale.block && l.lot === sale.lot);
  if (!open) throw new Error(`Lot ${sale.block}-${sale.lot} is not open for sale.`);
  const m = doc.models.find((x) => x.plan_code === sale.plan_code);
  if (!m) throw new Error("Pick one of the community's models.");
  if (m.facades?.length && !m.facades.includes(sale.facade)) throw new Error(`${m.plan_name} has no facade ${sale.facade}.`);
  if (!["L", "R"].includes(sale.swing)) throw new Error("Swing is L or R.");
  const known = new Set((m.options ?? []).map((o) => o.code));
  const bad = sale.options.filter((o) => !known.has(o));
  if (bad.length) throw new Error(`${m.plan_name} has no option ${bad.join(", ")}.`);
  if (m.min_lot_width && open.lot_width && Number(open.lot_width) < Number(m.min_lot_width)) {
    throw new Error(`${m.plan_name} needs a ${Number(m.min_lot_width)}' lot; ${open.block}-${open.lot} is ${Number(open.lot_width)}'.`);
  }
  return open;
}

/** Runs the generator for the lot and keeps its files in Plat's storage. Saves nothing in the database. */
export async function generateLotPlan(origin: string, c: CommunityRecord, open: OpenLot, sale: Sale) {
  const block = c.site.blocks?.[sale.block];
  if (!block) throw new Error(`Block ${sale.block} has no street or lot size in the community's site plan.`);
  const number = (open.address ?? "").match(/^\d+/)?.[0] ?? "";
  const secret = process.env.APS_CLIENT_SECRET;
  if (!secret) throw new Error("APS_CLIENT_SECRET is not set on the server.");
  const res = await fetch(`${origin}/api/lotplan`, {
    method: "POST", cache: "no-store",
    headers: { "Content-Type": "application/json", "x-plat-key": createHash("sha256").update(`plat-lotplan:${secret}`).digest("hex") },
    body: JSON.stringify({
      community: { name: c.name, code: c.code ?? c.slug.toUpperCase(), division: c.divisions.code },
      block: { street: block.street, lot_width: Number(open.lot_width ?? block.lot_width), lot_depth: Number(open.lot_depth ?? block.lot_depth) },
      setbacks_ft: c.site.setbacks_ft ?? { front: 20, side: 5, rear: 10 },
      lot: { ...sale, number }, date: today(c.timezone), permit: false,
    }),
  });
  const j = await res.json().catch(() => ({ error: `The generator answered ${res.status}.` }));
  if (!res.ok) throw new Error(`The lot plan generator failed: ${j.error ?? res.status}`);
  const key = lotKey(sale);
  const types: Record<string, string> = { dxf: "application/dxf", plot_plan: "application/pdf", permit_set: "application/pdf", plot_png: "image/png" };
  const files: LotFile[] = [];
  for (const f of j.files as { name: string; kind: LotFile["kind"]; b64: string }[]) {
    const bytes = Buffer.from(f.b64, "base64");
    const url = await storeFile(`communities/${c.slug}/lots/${key}/${f.name}`, bytes, types[f.kind] ?? "application/octet-stream");
    files.push({ name: f.name, kind: f.kind, url, bytes: bytes.length });
  }
  return { key, files, meta: j.meta as Record<string, any>, seconds: j.seconds as number };
}

/** Records the sale: lot, lot plan, generator job and a feed entry. */
export function recordSale(c: CommunityRecord, open: OpenLot, sale: Sale, files: LotFile[], meta: Record<string, any>, by: string) {
  return rpc<{ lot: string; key: string; job: string }>("lot_sell", {
    community: c.slug, phase: sale.phase, block: sale.block, lot: sale.lot, address: open.address,
    lot_width: open.lot_width, lot_depth: open.lot_depth, plan_code: sale.plan_code, facade: sale.facade, swing: sale.swing,
    options: sale.options, meta, by,
    files: files.filter((f) => f.kind !== "plot_png").map((f) => ({ name: f.name, url: f.url, bytes: f.bytes })),
    plot_png: files.find((f) => f.kind === "plot_png")?.url ?? null,
  });
}

/** Puts the lot plan into the lot's folder in the community's Forma project, with its attributes, and records the links. */
export function fileLot(token: string, slug: string, key: string) {
  return run("lot-file", token, { slug, key }, async (c) => {
    const com = await communityRecord(slug);
    if (!com.acc_project_id || !com.acc_hub_id) throw new Error(`${com.name} is not in Forma yet.`);
    const doc = await communityDoc(slug);
    const lot = doc.lots.find((l) => lotKey(l) === key);
    if (!lot?.plan_code) throw new Error(`Lot ${key} has no lot plan yet.`);
    const [row] = await serviceRows<{ extra: { files?: { name: string; url: string }[] } }>(
      `lots?select=extra&community_id=eq.${com.id}&phase=eq.${enc(lot.phase)}&block=eq.${enc(lot.block)}&lot_number=eq.${enc(lot.lot)}`);
    const files = row?.extra?.files ?? [];
    if (!files.length) throw new Error(`Lot ${key} has no generated files.`);
    const t = await getTemplateFresh(lot.plan_code);
    if (!t) throw new Error(`Plan ${lot.plan_code} is not in the library.`);
    const project = com.acc_project_id, deadline = Date.now() + 200_000;

    // folders: 04 - Lots / Phase / Block / Lot (+ its subfolders); existing ones are reused, never renamed
    const top = await c.all(`/project/v1/hubs/${enc(com.acc_hub_id)}/projects/${enc(project)}/topFolders`);
    const root = top.find((f) => f.attributes.displayName === "Project Files");
    if (!root) throw new Error("No Project Files folder in the community project.");
    const ensure = async (parent: string, name: string) => {
      const kids = await childFolders(c, project, parent);
      if (kids.get(name)) return kids.get(name)!;
      const r = await createFolder(c, project, parent, name);
      const id = r.ok ? r.json?.data?.id : (await childFolders(c, project, parent)).get(name);
      if (!id) throw new Error(`Couldn't create the folder ${name} (${r.status}).`);
      return id as string;
    };
    const path = ["04 - Lots", `Phase ${lot.phase}`, `Block ${lot.block}`, `Lot ${lot.lot}`];
    const ids: string[] = [];
    let parent = root.id as string;
    for (const name of path) { parent = await ensure(parent, name); ids.push(parent); }
    const lotFolder = parent;
    const subs = Object.fromEntries(await Promise.all(LOT_SUBFOLDERS.map(async (s) => [s, await ensure(lotFolder, s)] as const)));

    // attributes: the community project's definitions (they apply to the lot folders below 04 - Lots)
    const defIds = Object.fromEntries((await listDefs(c, project, ids[0])).map((d: any) => [d.name, d.id]));
    const values: Record<string, string> = {
      "Plan Code": t.plan_code, "Plan Name": t.plan_name, Division: t.division.code, Collection: t.collection ?? "",
      "Product Type": t.product_type === "townhome" ? "Townhome" : "Single-family", Stories: String(Number(t.stories)),
      Beds: String(t.beds + ((lot.options ?? []).includes("OPT-FLEX-BED") ? 1 : 0)),
      Baths: String(t.baths_full + 0.5 * t.baths_half), Garage: t.garage_bays ? `${t.garage_bays}-car` : "",
      "Heated SF": String(t.heated_sf), Swing: lot.swing ?? "", Facade: lot.facade ?? "",
      Lot: `Phase ${lot.phase} / Block ${lot.block} / Lot ${lot.lot}`,
      "Source Version": `${com.code ?? ""}_${t.plan_code}_${t.plan_name.replace(/\s+/g, "")}.dxf v${doc.models.find((m) => m.plan_code === t.plan_code)?.source_version ?? 1}`,
    };
    const body = Object.entries(values).filter(([n, v]) => defIds[n] !== undefined && v !== "").map(([n, value]) => ({ id: defIds[n], value }));

    const placed: Record<string, unknown>[] = [];
    let dwg: string | undefined;
    for (const f of files) {
      const drawing = f.name.endsWith(".dxf");
      const folder = drawing ? lotFolder : f.name.includes("plot-plan") ? subs["Plot Plan"] : f.name.includes("permit-set") ? subs["Permit Set"] : lotFolder;
      const listing = await listFolder(c, project, folder);
      let version = (listing.items.get(f.name) ?? (drawing ? listing.items.get(asDwg(f.name)) : undefined))?.version;
      if (!version) {
        const res = await fetch(f.url, { cache: "no-store" });
        if (!res.ok) throw new Error(`Couldn't read ${f.name} from storage (${res.status}).`);
        version = await uploadBytes(c, project, folder, f.name, Buffer.from(await res.arrayBuffer()), { deadline });
        if (body.length) await writeAttributes(c, project, version, body);
        // the generator writes DXF; cloud AutoCAD saves it as a real DWG (a new version of the same file, renamed)
        if (drawing && Date.now() < deadline - 60_000) {
          try {
            const item = (await listFolder(c, project, folder)).items.get(f.name)?.item;
            if (item) {
              const r = await toDwg(c, project, { folder_urn: folder, item_urn: item, version_urn: version, file_name: f.name });
              version = r.version;
              dwg = r.name;
            }
          } catch (e) {
            dwg = `still DXF: ${(e as Error).message.slice(0, 160)}`;
          }
        }
      } else if (body.length) await writeAttributes(c, project, version, body);
      placed.push({ folder, name: f.name });
    }

    // record where it all is, so the lot table links to Forma
    const folders: Record<string, unknown>[] = [];
    const filesOut: Record<string, unknown>[] = [];
    const parents = [root.id as string, ...ids];
    for (let i = 0; i < path.length; i++) {
      const l = await listFolder(c, project, parents[i]);
      const f = l.folders.get(path[i]);
      folders.push({ urn: ids[i], path: path.slice(0, i + 1).join(" / "), web_url: f?.web ?? null, lot: i === path.length - 1 ? key : undefined });
    }
    const lotListing = await listFolder(c, project, lotFolder);
    for (const s of LOT_SUBFOLDERS) {
      folders.push({ urn: subs[s], path: [...path, s].join(" / "), web_url: lotListing.folders.get(s)?.web ?? null, lot: key });
    }
    for (const [folder, listing] of [[lotFolder, lotListing], [subs["Plot Plan"], await listFolder(c, project, subs["Plot Plan"])]] as const) {
      for (const [name, it] of listing.items) {
        if (!files.some((f) => f.name === name || asDwg(f.name) === name)) continue;
        filesOut.push({ folder_urn: folder, item_urn: it.item, version_urn: it.version, version_number: it.versionNumber,
          file_name: name, role: /\.(dxf|dwg)$/i.test(name) ? "plan_dwg" : "sheets_pdf", web_url: it.web, size: it.size, lot: key });
      }
    }
    const recorded = await rpc("community_files_record", { community: slug, hub: com.acc_hub_id, project, folders, files: filesOut });
    return { lot: key, folder: path.join(" / "), files: placed.length, attributes: body.length, ...(dwg ? { dwg } : {}), recorded };
  });
}
