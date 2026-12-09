// Forma webhook (dm.version.added): a file got a new version. Answer at once, then read it after the response
// (lib/aps/forma-sync.ts) with the stored sign-in. Signed with the app's webhook secret; each version is handled once.
// A repriced takeoff workbook then republishes the workbooks of every plan the new price touched.
/* eslint-disable @typescript-eslint/no-explicit-any -- the webhook payload is read loosely on purpose */
import { revalidatePath, revalidateTag } from "next/cache";
import { after, type NextRequest, NextResponse } from "next/server";
import { Client } from "@/lib/aps/checks";
import { serviceDb } from "@/lib/aps/db";
import { processVersion, republishTakeoffs, signatureOk } from "@/lib/aps/forma-sync";
import { serviceAccessToken } from "@/lib/aps/service-session";
import { DATA_TAG } from "@/lib/library";

export const maxDuration = 300;

export async function POST(req: NextRequest) {
  const body = await req.text();
  if (!signatureOk(body, req.headers.get("x-adsk-signature"))) {
    console.log(`[plat-hook] ${JSON.stringify({ refused: "signature" })}`);
    return NextResponse.json({ error: "signature" }, { status: 401 });
  }
  let j: any;
  try { j = JSON.parse(body); } catch { return NextResponse.json({ error: "json" }, { status: 400 }); }
  const p = j.payload ?? {};
  const item: string | undefined = p.lineageUrn;
  const version: string | undefined = p.source ?? j.resourceUrn;
  const number = Number(p.version ?? String(version ?? "").match(/version=(\d+)/)?.[1] ?? 0);
  if (!item || !version || !number) return NextResponse.json({ ok: true, note: "no version in the payload" });

  // once per version: webhook_events keeps the version URN as its key
  const d = serviceDb();
  const saved = await fetch(`${d.url}/rest/v1/webhook_events`, {
    method: "POST", headers: { ...d.headers, Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ event_id: version, hook_event: j.hook?.event ?? "dm.version.added", resource_urn: item, payload: j }),
    cache: "no-store",
  });
  const fresh = saved.ok ? ((await saved.json()) as unknown[]).length > 0 : true;
  if (!fresh) return NextResponse.json({ ok: true, note: "already handled" });

  after(async () => {
    const t0 = Date.now();
    try {
      const { token } = await serviceAccessToken();
      const out = await processVersion(new Client(token), { item, version, number, source: "webhook" });
      await fetch(`${d.url}/rest/v1/webhook_events?event_id=eq.${encodeURIComponent(version)}`, {
        method: "PATCH", headers: d.headers, body: JSON.stringify({ processed_at: new Date().toISOString() }), cache: "no-store",
      }).catch(() => null);
      if (out.state !== "skipped") {
        revalidateTag(DATA_TAG, { expire: 0 });
        revalidatePath("/", "layout"); // the prerendered pages too, so the next visit shows the change
      }
      console.log(`[plat-hook] ${JSON.stringify({ file: out.file, version: out.version, state: out.state, note: out.note, ms: Date.now() - t0 })}`);
      // a price changed in a takeoff workbook: the repriced plans' workbooks get new versions in Forma
      if (out.republish) {
        const r = await republishTakeoffs(token, req.nextUrl.origin, out.republish);
        console.log(`[plat-hook] ${JSON.stringify({ republished: out.republish.plans, ...r, ms: Date.now() - t0 })}`);
      }
    } catch (e) {
      console.log(`[plat-hook] ${JSON.stringify({ item, version: number, error: (e as Error).message, ms: Date.now() - t0 })}`);
    }
  });
  return NextResponse.json({ ok: true });
}
