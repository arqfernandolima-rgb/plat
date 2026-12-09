// Forma webhooks. dm.version.added: a file got a new version. Answer at once, then read it after the response
// (lib/aps/forma-sync.ts) with the stored sign-in. Signed with the app's webhook secret; each version is handled once.
// A repriced takeoff workbook then republishes the workbooks of every plan the new price touched.
// autodesk.construction.issues (issue created, updated, deleted, restored in a community's Forma project): read the
// community's field items again (lib/aps/build.ts syncField), so Home's "Needs you today" and the community page follow.
/* eslint-disable @typescript-eslint/no-explicit-any -- the webhook payload is read loosely on purpose */
import { createHash } from "node:crypto";
import { revalidatePath, revalidateTag } from "next/cache";
import { after, type NextRequest, NextResponse } from "next/server";
import { syncField } from "@/lib/aps/build";
import { Client, bare } from "@/lib/aps/checks";
import { serviceDb, serviceRows } from "@/lib/aps/db";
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
  if (j.hook?.system === "autodesk.construction.issues" || String(j.hook?.event ?? "").startsWith("issue.")) return issueEvent(j, body);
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

/** An issue changed in a community's Forma project. A burst of edits (each field saved on its own) sends several events:
 * each waits a moment and only the latest one for the project reads Forma, so one edit costs one read. */
async function issueEvent(j: any, body: string) {
  const p = j.payload ?? {};
  const project = bare(String(p.projectId ?? p.containerId ?? j.hook?.scope?.project ?? ""));
  const event = String(j.hook?.event ?? "issue");
  if (!project) return NextResponse.json({ ok: true, note: "no project in the payload" });
  const d = serviceDb();
  const id = `issue:${createHash("sha1").update(body).digest("hex")}`; // a retry carries the same body
  const resource = `project:${project}`;
  const saved = await fetch(`${d.url}/rest/v1/webhook_events`, {
    method: "POST", headers: { ...d.headers, Prefer: "resolution=ignore-duplicates,return=representation" },
    body: JSON.stringify({ event_id: id, hook_event: event, resource_urn: resource, payload: j }), cache: "no-store",
  });
  const rows = saved.ok ? ((await saved.json()) as { received_at: string }[]) : [];
  if (saved.ok && !rows.length) return NextResponse.json({ ok: true, note: "already handled" });
  const received = rows[0]?.received_at ?? new Date().toISOString();

  after(async () => {
    const t0 = Date.now();
    try {
      await new Promise((r) => setTimeout(r, 4000));
      const newer = await serviceRows<{ event_id: string }>(
        `webhook_events?select=event_id&resource_urn=eq.${encodeURIComponent(resource)}&hook_event=like.issue.*&received_at=gt.${encodeURIComponent(received)}&limit=1`);
      if (newer.length) { console.log(`[plat-hook] ${JSON.stringify({ event, project, state: "a later event reads it" })}`); return; }
      const [com] = await serviceRows<{ slug: string }>(
        `communities?select=slug&acc_project_id=in.(${encodeURIComponent(`b.${project}`)},${encodeURIComponent(project)})`);
      if (!com) { console.log(`[plat-hook] ${JSON.stringify({ event, project, state: "not a community in Plat" })}`); return; }
      const { token } = await serviceAccessToken();
      const r = await syncField(token, com.slug);
      await fetch(`${d.url}/rest/v1/webhook_events?event_id=eq.${encodeURIComponent(id)}`, {
        method: "PATCH", headers: d.headers, body: JSON.stringify({ processed_at: new Date().toISOString() }), cache: "no-store",
      }).catch(() => null);
      if (r.ok) {
        revalidateTag(DATA_TAG, { expire: 0 });
        revalidatePath("/", "layout");
      }
      console.log(`[plat-hook] ${JSON.stringify({ event, issue: p.id ?? p.issueId, community: com.slug, ok: r.ok, error: r.error, summary: r.summary, keys: Object.keys(p), ms: Date.now() - t0 })}`);
    } catch (e) {
      console.log(`[plat-hook] ${JSON.stringify({ event, project, error: (e as Error).message, ms: Date.now() - t0 })}`);
    }
  });
  return NextResponse.json({ ok: true });
}
