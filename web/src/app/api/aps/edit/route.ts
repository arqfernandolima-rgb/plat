// Dev console, next to /api/aps: simulate someone's edit in Forma, saved as a new version of a file Plat tracks.
// - a drawing: cloud AutoCAD opens the latest version, runs the given script lines (STRETCH, ATTEDIT ...) and saves it as
//   a new DWG version, as if someone had opened it in AutoCAD and saved: POST {item, script};
// - a takeoff workbook: the given cells of the Takeoff sheet get new numbers and the workbook goes up as a new version, as
//   if an estimator had changed them in Excel: POST {item, cells: {"H6": 9.75, "I6": 12.5}}.
// Plat does not mark the version as its own, so the Forma webhook reads it like any other. Signed-in user only, same
// header as the console; logged as [plat-edit].
import { type NextRequest, NextResponse } from "next/server";
import { Client } from "@/lib/aps/checks";
import { serviceRows } from "@/lib/aps/db";
import { toDwg } from "@/lib/aps/dwg";
import { downloadVersion, uploadBytes } from "@/lib/aps/files";
import type { TrackedFile } from "@/lib/aps/forma-sync";
import { accessToken } from "@/lib/aps/session";
import { patchCells } from "@/lib/xlsx";

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  if (req.headers.get("x-plat-console") !== "1") return NextResponse.json({ error: "console header missing" }, { status: 400 });
  const { item, script, cells } = (await req.json().catch(() => ({}))) as { item?: string; script?: string; cells?: Record<string, number> };
  const edit = typeof script === "string" && script.length <= 4000 ? "script"
    : cells && Object.keys(cells).length && Object.entries(cells).every(([k, v]) => /^[A-Z]{1,3}\d{1,5}$/.test(k) && Number.isFinite(v)) ? "cells" : null;
  if (!item || !edit) return NextResponse.json({ error: "item and a script (up to 4000 characters) or cells ({\"H6\": 9.75}) are needed" }, { status: 400 });
  let token: string;
  try { token = await accessToken(); } catch { return NextResponse.json({ error: "Sign in with Autodesk first." }, { status: 401 }); }
  const [f] = await serviceRows<TrackedFile>(`acc_files?select=id,project_id,folder_urn,item_urn,version_urn,version_number,file_name,role&item_urn=eq.${encodeURIComponent(item)}`);
  if (!f) return NextResponse.json({ error: "Plat doesn't track that file" }, { status: 404 });
  const c = new Client(token);
  try {
    if (edit === "cells") {
      if (f.role !== "takeoff") return NextResponse.json({ error: "cells are for takeoff workbooks" }, { status: 400 });
      const t0 = Date.now();
      const bytes = patchCells(await downloadVersion(c, f.project_id, f.version_urn), "Takeoff", cells!);
      const version = await uploadBytes(c, f.project_id, f.folder_urn, f.file_name, bytes, { item: f.item_urn, deadline: Date.now() + 120_000 });
      console.log(`[plat-edit] ${JSON.stringify({ file: f.file_name, cells, version })}`);
      return NextResponse.json({ ok: true, file: f.file_name, versionUrn: version, seconds: Math.round((Date.now() - t0) / 1000) });
    }
    const r = await toDwg(c, f.project_id, f, script!.endsWith("\n") ? script! : `${script}\n`);
    console.log(`[plat-edit] ${JSON.stringify({ file: f.file_name, version: r.number, seconds: r.seconds })}`);
    return NextResponse.json({ ok: true, file: r.name, version: r.number, versionUrn: r.version, seconds: r.seconds });
  } catch (e) {
    console.log(`[plat-edit] ${JSON.stringify({ file: f.file_name, error: (e as Error).message.slice(0, 300) })}`);
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
