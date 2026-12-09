// Every plan drawing Plat keeps in Forma as a DXF becomes the same drawing saved as a real DWG (cloud AutoCAD), as a
// new version of the same file: library templates, community models and lot plans. Time-boxed; run it again until
// nothing is left. Community models and lot plans that were current stay current (forma_converted()).
import "server-only";
import { type Client, run } from "./checks";
import { rpc, serviceDb, serviceRows } from "./db";
import { toDwg } from "./dwg";
import type { TrackedFile } from "./forma-sync";

const COLS = "id,hub_id,project_id,folder_urn,item_urn,version_urn,version_number,file_name,role,template_id,community_model_id,lot_id,plat_write_at";
const LANES = 4;
const kindOf = (f: TrackedFile) => (f.lot_id ? "lot plan" : f.community_model_id ? "community model" : "template");

async function markWriting(id: string, on: boolean) {
  const d = serviceDb();
  await fetch(`${d.url}/rest/v1/acc_files?id=eq.${id}`, {
    method: "PATCH", headers: d.headers, body: JSON.stringify({ plat_write_at: on ? new Date().toISOString() : null }), cache: "no-store",
  }).catch(() => null);
}

/** Converts one tracked DXF; used by the batch below and right after a new plan is published. */
export async function convertOne(c: Client, f: TrackedFile) {
  await markWriting(f.id, true);
  try {
    const r = await toDwg(c, f.project_id, f);
    await rpc("forma_converted", { item_urn: f.item_urn, version_urn: r.version, version_number: r.number || f.version_number + 1, file_name: r.name });
    return r;
  } catch (e) {
    await markWriting(f.id, false);
    throw e;
  }
}

export function convertDrawings(token: string, opts: { dryRun: boolean; plan?: string; budgetMs?: number }) {
  return run("convert-dwg", token, opts, async (c) => {
    const t0 = Date.now();
    const budget = opts.budgetMs ?? 230_000;
    let files = await serviceRows<TrackedFile & { templates: { plan_code: string } | null }>(
      `acc_files?select=${COLS},templates!acc_files_template_id_fkey(plan_code)&role=eq.plan_dwg&file_name=ilike.*.dxf&order=lot_id.nullsfirst,community_model_id.nullsfirst,file_name`);
    if (opts.plan) files = files.filter((f) => f.templates?.plan_code === opts.plan && !f.community_model_id && !f.lot_id);
    const byKind: Record<string, number> = {};
    for (const f of files) byKind[kindOf(f)] = (byKind[kindOf(f)] ?? 0) + 1;
    if (opts.dryRun) {
      return { toConvert: files.length, byKind, rows: files.map((f) => ({ path: `${kindOf(f)} / ${f.file_name}`, state: "pending" })) };
    }
    const rows: { path: string; state: string; note?: string }[] = [];
    const queue = [...files];
    const lane = async () => {
      for (let f = queue.shift(); f; f = queue.shift()) {
        const row = { path: `${kindOf(f)} / ${f.file_name}`, state: "pending", note: undefined as string | undefined };
        rows.push(row);
        if (Date.now() - t0 > budget) { row.note = "time ran out; run again"; continue; }
        try {
          const r = await convertOne(c, f);
          row.state = "versioned";
          row.note = `${r.name}, version ${r.number}, ${r.seconds} s in AutoCAD`;
        } catch (e) {
          row.state = "failed";
          row.note = (e as Error).message.slice(0, 240);
        }
      }
    };
    await Promise.all(Array.from({ length: LANES }, lane));
    const done = rows.filter((r) => r.state === "versioned").length;
    return { converted: done, failed: rows.filter((r) => r.state === "failed").length, left: files.length - done, byKind,
      seconds: Math.round((Date.now() - t0) / 1000), rows };
  });
}
