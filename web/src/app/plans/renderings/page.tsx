import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import refs from "@/data/rendering_refs.json";
import { assetsFor, day, getLibrary, getRenderings, type Rendering, type Template } from "@/lib/library";
import { link } from "../../ui";
import { Generator, type Job } from "./generator";
import { ApprovePassed } from "./approve-passed";
import { RenderingDecision } from "./decide";
import { Recheck } from "./recheck";

export const metadata: Metadata = { title: "Renderings" };
export const maxDuration = 300; // one rendering is two image calls and two checks at most

export default function RenderingsPage() {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 sm:px-6">
      <Link href="/plans" className={`text-sm text-graphite ${link}`}>Plan Library</Link>
      <h1 className="lettering mt-4 text-5xl font-semibold tracking-tight">Renderings</h1>
      <p className="mt-3 max-w-2xl text-lg text-graphite">
        AI renderings of each facade. The elevation drawing sets the house; the builder&apos;s listing images set the
        camera, light and landscaping. Each one is checked against the drawing automatically, then waits for a person to
        approve it. Approved renderings earn the rendering points of the completeness score.
      </p>
      <Suspense fallback={<p className="mt-8 text-graphite">Loading plans.</p>}>
        <GeneratorPanel />
      </Suspense>
      <Suspense fallback={<p className="mt-8 text-graphite">Loading renderings.</p>}>
        <List />
      </Suspense>
    </main>
  );
}

async function GeneratorPanel() {
  await connection();
  const [{ templates }, existing] = await Promise.all([getLibrary(), getRenderings()]);
  const done = [...new Set(existing.map((r) => `${r.plan_code}/${r.facade}/${r.variant}`))];
  // Facades with a drawing and no rendering waiting or approved, archive copies included.
  const covered = new Set(existing.filter((r) => r.variant === "drawing" && (r.status === "generated" || r.status === "approved"))
    .map((r) => `${r.plan_code}/${r.facade}`));
  const missing: Job[] = templates.flatMap((t) => t.facades
    .filter((f) => assetsFor(t).elevations[f.label] && !covered.has(`${t.plan_code}/${f.label}`))
    .map((f) => ({ plan: t.plan_code, name: t.plan_name, facade: f.label, variant: "drawing" as const })));
  const plans = templates
    .map((t) => ({ code: t.plan_code, name: t.plan_name, facades: t.facades.map((f) => f.label).filter((l) => assetsFor(t).elevations[l]) }))
    .filter((p) => p.facades.length)
    .sort((a, b) => a.name.localeCompare(b.name));
  const names = new Map(plans.map((p) => [p.code, p.name]));
  const pilot: Job[] = (refs.pilot as { plan: string; facade: string; variant: "drawing" | "photo" }[])
    .filter((j) => names.has(j.plan))
    .map((j) => ({ ...j, name: names.get(j.plan)! }));
  return <Generator plans={plans} pilot={pilot} photoPlans={Object.keys(refs.plans)} done={done} missing={missing} />;
}

const VARIANT = { drawing: "From the drawing", photo: "From the listing image" };
const STATUS = { queued: "Queued", generated: "Waiting for approval", approved: "Approved", rejected: "Rejected" };

async function List() {
  await connection(); // always fresh: a new rendering shows up on the next refresh
  const [items, { templates }] = await Promise.all([getRenderings(), getLibrary()]);
  const byCode = new Map(templates.map((t) => [t.plan_code, t]));
  if (!items.length) return <p className="mt-10 border-t border-ink pt-6 text-lg">No renderings yet. Generate the pilot set above.</p>;
  const waiting = items.filter((r) => r.status === "generated").length;
  const approvedKeys = new Set(items.filter((r) => r.status === "approved").map((r) => `${r.plan_code}/${r.facade}`));
  const passKeys = new Set(items.filter((r) => r.status === "generated" && r.variant === "drawing" && r.check_result?.verdict === "pass"
    && !approvedKeys.has(`${r.plan_code}/${r.facade}`)).map((r) => `${r.plan_code}/${r.facade}`));
  return (
    <section className="mt-12" aria-labelledby="list">
      <h2 id="list" className="lettering flex flex-wrap items-center justify-between gap-3 border-b border-ink pb-2 text-2xl font-semibold">
        <span>
          {items.length} {items.length === 1 ? "rendering" : "renderings"}
          {waiting > 0 && <span className="font-normal text-graphite"> {waiting} waiting for approval</span>}
        </span>
        <ApprovePassed count={passKeys.size} />
      </h2>
      <ul>{items.map((r) => <Item key={r.id} r={r} plan={byCode.get(r.plan_code)} />)}</ul>
    </section>
  );
}

function Check({ r }: { r: Rendering }) {
  const c = r.check_result;
  if (!c || c.verdict === "unchecked") return <p className="text-sm text-graphite">Not checked{c?.error ? `: ${c.error.slice(0, 120)}` : ""}.</p>;
  const pair = (label: string, v?: [number, number]) => v ? <li>{label}: drawing {v[0]}, rendering {v[1]}</li> : null;
  return (
    <div>
      <p className={c.verdict === "pass" ? "font-semibold" : "font-semibold underline decoration-npblue decoration-wavy underline-offset-4"}>
        {c.verdict === "pass" ? "Matches the drawing" : "Doesn't match the drawing"}
        {r.attempts > 1 && <span className="font-normal text-graphite"> (second try)</span>}
      </p>
      {c.notes && <p className="text-sm text-graphite">{c.notes}</p>}
      <ul className="mt-1 text-sm text-graphite">
        {pair("Stories", c.stories)}{pair("Garage doors", c.garage_doors)}{pair("Front windows", c.front_windows)}
      </ul>
    </div>
  );
}

function Item({ r, plan }: { r: Rendering; plan?: Template }) {
  const drawing = assetsFor(plan ?? r.plan_code).elevations[r.facade];
  return (
    <li className="grid gap-x-8 gap-y-4 border-b border-poche py-8 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <div className="min-w-0">
        {r.image_url ? (
          <Image src={r.image_url} width={1536} height={1024} alt={`${r.plan_name} facade ${r.facade}, AI rendering`}
            className="h-auto w-full border border-poche" sizes="(min-width: 1024px) 60vw, 100vw" />
        ) : <p className="py-24 text-center text-graphite">No image.</p>}
        <p className="mt-2 text-sm text-graphite">AI concept rendering. Actual homes, materials and landscaping vary.</p>
      </div>
      <div className="space-y-5">
        <div>
          <h3 className="lettering text-3xl font-semibold tracking-tight">
            <Link href={`/plans/${r.plan_code}`} className="hover:underline hover:decoration-npblue hover:decoration-4 hover:underline-offset-4">{r.plan_name}</Link>{" "}
            <span className="text-xl font-normal text-graphite">{r.plan_code}, facade {r.facade}</span>
          </h3>
          <p className="text-graphite">{r.style}. {VARIANT[r.variant]}.</p>
          {r.scene && <p className="text-sm text-graphite">Scene: {r.scene}.</p>}
        </div>
        {drawing && (
          <figure>
            <Image src={drawing.src} width={drawing.w} height={drawing.h} alt={`${r.plan_name} facade ${r.facade} elevation drawing`}
              className="h-auto w-full border border-poche bg-paper p-1" />
            <figcaption className="mt-1 text-sm text-graphite">The drawing it follows</figcaption>
          </figure>
        )}
        <div>
          <Check r={r} />
          {r.status !== "rejected" && <Recheck id={r.id} />}
        </div>
        <div>
          <p className="font-medium">{STATUS[r.status]}{r.decided_by && r.status !== "generated" ? ` by ${r.decided_by}` : ""}
            {r.approved_at ? `, ${day(r.approved_at)}` : ""}</p>
          {r.note && <p className="text-sm text-graphite">{r.note}</p>}
          {r.status === "generated" && <RenderingDecision id={r.id} />}
        </div>
      </div>
    </li>
  );
}
