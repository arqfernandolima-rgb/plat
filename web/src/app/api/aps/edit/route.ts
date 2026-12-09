// Dev console, next to /api/aps: simulate an architect's edit. Cloud AutoCAD opens the latest version of a drawing Plat
// tracks, runs the given script lines (STRETCH, ATTEDIT ...) and saves it as a new DWG version of the same file, as
// if someone had opened it in AutoCAD and saved. Plat does not mark the version as its own, so the Forma webhook reads
// it like any other. Signed-in user only, same header as the console; logged as [plat-edit].
import { type NextRequest, NextResponse } from "next/server";
import { Client } from "@/lib/aps/checks";
import { serviceRows } from "@/lib/aps/db";
import { toDwg } from "@/lib/aps/dwg";
import type { TrackedFile } from "@/lib/aps/forma-sync";
import { accessToken } from "@/lib/aps/session";

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  if (req.headers.get("x-plat-console") !== "1") return NextResponse.json({ error: "console header missing" }, { status: 400 });
  const { item, script } = (await req.json().catch(() => ({}))) as { item?: string; script?: string };
  if (!item || typeof script !== "string" || script.length > 4000) return NextResponse.json({ error: "item and script (up to 4000 characters) are needed" }, { status: 400 });
  let token: string;
  try { token = await accessToken(); } catch { return NextResponse.json({ error: "Sign in with Autodesk first." }, { status: 401 }); }
  const [f] = await serviceRows<TrackedFile>(`acc_files?select=id,project_id,folder_urn,item_urn,version_urn,version_number,file_name,role&item_urn=eq.${encodeURIComponent(item)}`);
  if (!f) return NextResponse.json({ error: "Plat doesn't track that file" }, { status: 404 });
  const c = new Client(token);
  try {
    const r = await toDwg(c, f.project_id, f, script.endsWith("\n") ? script : `${script}\n`);
    console.log(`[plat-edit] ${JSON.stringify({ file: f.file_name, version: r.number, seconds: r.seconds })}`);
    return NextResponse.json({ ok: true, file: r.name, version: r.number, versionUrn: r.version, seconds: r.seconds });
  } catch (e) {
    console.log(`[plat-edit] ${JSON.stringify({ file: f.file_name, error: (e as Error).message.slice(0, 300) })}`);
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
