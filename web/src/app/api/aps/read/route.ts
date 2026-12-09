// Dev console, next to /api/aps and /api/aps/edit: read the current version of a drawing Plat tracks the way the intake
// reads a new plan (a DWG through cloud AutoCAD's DXFOUT) and return what the reader found: program, facades with their
// materials, options and the drawing checks. For checking that a DWG saved in AutoCAD still reads like the DXF Plat
// wrote. Signed-in user only, same header as the console; logged as [plat-read].
import { type NextRequest, NextResponse } from "next/server";
import { Client } from "@/lib/aps/checks";
import { serviceRows } from "@/lib/aps/db";
import { drawingText } from "@/lib/aps/dwg";
import { accessToken } from "@/lib/aps/session";
import { readDrawing } from "@/lib/plan-intake";

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  if (req.headers.get("x-plat-console") !== "1") return NextResponse.json({ error: "console header missing" }, { status: 400 });
  const { item, areas } = (await req.json().catch(() => ({}))) as { item?: string; areas?: "stated" | "drawn" };
  if (!item) return NextResponse.json({ error: "item is needed" }, { status: 400 });
  let token: string;
  try { token = await accessToken(); } catch { return NextResponse.json({ error: "Sign in with Autodesk first." }, { status: 401 }); }
  const [f] = await serviceRows<{ project_id: string; version_urn: string; file_name: string }>(
    `acc_files?select=project_id,version_urn,file_name&item_urn=eq.${encodeURIComponent(item)}`);
  if (!f) return NextResponse.json({ error: "Plat doesn't track that file" }, { status: 404 });
  try {
    const read = await drawingText(new Client(token), f.project_id, f.version_urn);
    const d = readDrawing(read.text, { sheets: true }, areas === "drawn" ? "drawn" : "stated");
    const x = d.facts as unknown as Record<string, unknown> & { rooms: unknown[]; facades?: { label: string; materials?: unknown[] }[] };
    const out = {
      file: read.name, version: read.number, via: read.via, seconds: read.seconds, dxfBytes: read.text.length,
      facts: Object.fromEntries(Object.entries(x).filter(([, v]) => typeof v !== "object" || v === null)),
      rooms: x.rooms.length,
      facades: (x.facades ?? []).map((fa) => ({ label: fa.label, materials: fa.materials?.length ?? 0 })),
      checks: d.checks.map((c) => ({ code: c.code, earned: c.earned, of: c.points, detail: c.detail })),
      previews: d.previews.map((p) => p.title),
    };
    console.log(`[plat-read] ${JSON.stringify({ file: read.name, version: read.number, heated: x.heated_sf, facades: out.facades.length })}`);
    return NextResponse.json(out);
  } catch (e) {
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 502 });
  }
}
