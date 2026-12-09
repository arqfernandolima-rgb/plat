"use client";

import Link from "next/link";
import { useRef, useState } from "react";
import { type Check, type Meta, DUP_THRESHOLD, band, metaChecks, route, total } from "@/lib/plan-score";
import { type Analysis, type PlanForm, addPlan, analyzePlan, publishAdded } from "./actions";

type Ok = Extract<Analysis, { ok: true }>;
type Stage = { label: string; status: "waiting" | "running" | "done" | "failed" | "skipped"; message?: string };

const button = "h-11 shrink-0 bg-ink px-5 font-medium text-paper hover:bg-graphite disabled:bg-poche disabled:text-graphite";
const quiet = "h-11 shrink-0 border border-ink px-5 hover:bg-trace disabled:border-poche disabled:text-graphite";
const field = "h-11 w-full border border-ink bg-paper px-3 text-ink";
const label = "flex flex-col gap-1 text-sm text-graphite";
const linkCls = "underline decoration-npblue decoration-2 underline-offset-4 hover:decoration-ink";
const AREAS: [Check["area"], string][] = [
  ["drawings", "Drawings"], ["standard", "Drawing standard"], ["metadata", "Metadata"], ["renderings", "Renderings"], ["cost", "Cost"],
];
const PRODUCTS: [string, string][] = [["single_family", "Single-family"], ["townhome", "Townhome"], ["paired_villa", "Paired villa"], ["condo", "Condo"]];
const SAMPLES = [
  { dxf: "2186_Bayberry_L.dxf", pdf: "2186_Bayberry_L_sheets.pdf", name: "Bayberry", note: "a new plan, drawn to the standard" },
  { dxf: "1712_Sandpiper_L.dxf", pdf: "1712_Sandpiper_L_sheets.pdf", name: "Sandpiper", note: "a Tampa copy of a Houston plan" },
  { dxf: "2960_Linden_L.dxf", pdf: "2960_Linden_L_sheets.pdf", name: "Linden", note: "an old drawing off the standard" },
];
const kb = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
const pct = (v: number) => `${Math.round(v * 100)}%`;
const svgUrl = (svg: string) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;

/** Draws an SVG preview onto a canvas and returns it as a PNG (stored with the plan, and fed to the renderings later). */
async function toPng(svg: string): Promise<{ blob: Blob; w: number; h: number }> {
  const m = svg.match(/width="(\d+)" height="(\d+)"/);
  const w = Number(m?.[1] ?? 1600), h = Number(m?.[2] ?? 900);
  const img = new Image();
  img.src = svgUrl(svg);
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);
  const blob = await new Promise<Blob>((ok, no) => canvas.toBlob((b) => (b ? ok(b) : no(new Error("Couldn't make the preview image."))), "image/png"));
  return { blob, w, h };
}

export function AddPlan({ divisions, collections, archetypes, user }: {
  divisions: { code: string; name: string }[]; collections: Record<string, string[]>; archetypes: [string, string][]; user: string | null;
}) {
  const [dxf, setDxf] = useState<File | null>(null);
  const [pdf, setPdf] = useState<File | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [a, setA] = useState<Ok | null>(null);
  const [form, setForm] = useState<PlanForm | null>(null);
  const [view, setView] = useState("");
  const [stages, setStages] = useState<Stage[] | null>(null);
  const [result, setResult] = useState<{ code: string; route: "library" | "review"; forma: string | null } | null>(null);
  const dxfInput = useRef<HTMLInputElement>(null);
  const pdfInput = useRef<HTMLInputElement>(null);

  async function check(d = dxf, p = pdf) {
    if (!d) { setError("Pick a DWG or DXF file."); return; }
    setBusy("Reading the drawing");
    setError("");
    const fd = new FormData();
    fd.set("dxf", d);
    if (p) fd.set("pdf", p);
    const r = await analyzePlan(fd).catch((e: Error) => ({ ok: false as const, message: e.message }));
    setBusy("");
    if (!r.ok) { setError(r.message); setA(null); return; }
    setA(r);
    setView(r.previews[0] ? `${r.previews[0].kind}-${r.previews[0].key}` : "");
    const f = r.facts;
    setForm({
      plan_code: f.plan_code, plan_name: f.plan_name, division: divisions.some((x) => x.code === f.division) ? f.division : "",
      collection: f.collection, archetype: "", product_type: "single_family",
      min_lot_width_ft: f.min_lot_width_ft ? String(f.min_lot_width_ft) : "", source: "",
      descriptions: Object.fromEntries(f.facades.map((x) => [x.label, [x.style, ...x.materials.map((m) => m.description.toLowerCase())
        .filter((m) => !/door|window|trim|shingle|garage/.test(m)).slice(0, 3)].filter(Boolean).join(", ")])),
    });
  }

  async function sample(s: (typeof SAMPLES)[number]) {
    setBusy(`Loading ${s.name}`);
    const [d, p] = await Promise.all([s.dxf, s.pdf].map(async (n) => {
      const res = await fetch(`/samples/${n}`);
      return new File([await res.blob()], n, { type: n.endsWith(".pdf") ? "application/pdf" : "application/dxf" });
    }));
    setDxf(d); setPdf(p);
    await check(d, p);
  }

  // the score as it will be recorded: the drawing's checks plus the metadata on the form
  const meta: Meta | null = a && form ? {
    plan_code: form.plan_code, plan_name: form.plan_name, division: form.division, collection: form.collection,
    archetype: form.archetype, product_type: form.product_type, stories: a.facts.stories, beds: a.facts.beds,
    baths_full: a.facts.baths_full, garage_bays: a.facts.garage_bays, heated_sf: a.facts.heated_sf,
    min_lot_width_ft: Number(form.min_lot_width_ft) || null, source: form.source, swings: ["L", "R"], optionLayersRecorded: true,
  } : null;
  const checks = a && meta ? [...a.checks, ...metaChecks(meta)] : [];
  const score = total(checks);
  const routed = a ? route(checks, a.similar) : null;
  const codeTaken = a && form && form.plan_code === a.facts.plan_code ? a.codeTaken : null;
  const blockers = [
    !form?.plan_code.trim() ? "Give the plan a code." : codeTaken ? `Plan code ${form.plan_code} is already ${codeTaken}.` : "",
    !form?.plan_name.trim() ? "Give the plan a name." : "", !form?.division ? "Pick the division." : "",
    a && !a.facts.rooms.length ? "The drawing has no rooms on A-AREA, so Plat can't read its program." : "",
    !user ? "Sign in with Autodesk to add plans." : "",
  ].filter(Boolean);

  async function add() {
    if (!a || !form || !dxf || blockers.length) return;
    const list: Stage[] = [
      { label: "Draw the previews", status: "running" }, { label: "Save the plan and its checks", status: "waiting" },
      { label: "Publish it to Plat - Plan Library in Forma", status: "waiting" },
    ];
    const set = (i: number, s: Partial<Stage>) => { list[i] = { ...list[i], ...s }; setStages([...list]); };
    setStages([...list]);
    const fd = new FormData();
    fd.set("dxf", dxf);
    if (pdf) fd.set("pdf", pdf);
    fd.set("form", JSON.stringify(form));
    try {
      for (const p of a.previews) {
        const png = await toPng(p.svg);
        fd.set(`img-${p.kind}-${p.key}`, new File([png.blob], `${p.kind}-${p.key}.png`, { type: "image/png" }));
        fd.set(`size-${p.kind}-${p.key}`, `${png.w}x${png.h}`);
      }
      set(0, { status: "done", message: `${a.previews.length} images` });
    } catch (e) {
      set(0, { status: "skipped", message: `${(e as Error).message} The plan is saved without previews.` });
    }
    set(1, { status: "running" });
    const r = await addPlan(fd).catch((e: Error) => ({ ok: false, message: e.message }) as Awaited<ReturnType<typeof addPlan>>);
    if (!r.ok || !r.code) { set(1, { status: "failed", message: r.message }); return; }
    set(1, { status: "done", message: r.route === "library" ? `In the library, first score ${r.score} of 100.` : `Waiting in Needs review, first score ${r.score} of 100.` });
    setResult({ code: r.code, route: r.route ?? "review", forma: null });
    await publish(r.code, list);
  }

  /** Publishes the added plan to the plan library project; also the retry when Forma didn't answer. */
  async function publish(code: string, list = stages ?? []) {
    const set = (s: Partial<Stage>) => { list[2] = { ...list[2], ...s }; setStages([...list]); };
    set({ status: "running", message: undefined });
    const pub = await publishAdded(code).catch((e: Error) => ({ ok: false, message: e.message, url: null }));
    set({ status: pub.ok ? "done" : "failed", message: pub.ok ? pub.message : `${pub.message} Try again, or publish it later from Forma setup, step 7.` });
    if (pub.url) setResult((r) => (r ? { ...r, forma: pub.url ?? null } : r));
  }

  const reset = () => { setA(null); setForm(null); setStages(null); setResult(null); setDxf(null); setPdf(null); setError(""); };
  const set = (k: keyof PlanForm) => (v: string) => setForm((f) => (f ? { ...f, [k]: v } : f));

  // ---------------------------------------------------------------- 1. the drawing
  if (!a || !form) {
    return (
      <section className="mt-10 max-w-3xl" aria-labelledby="drawing">
        <h2 id="drawing" className="lettering border-b border-ink pb-2 text-3xl font-semibold tracking-tight">The drawing</h2>
        <div className="mt-6 grid gap-5 sm:grid-cols-2">
          <FilePick label="Drawing (DWG or DXF)" required file={dxf} accept=".dwg,.dxf" input={dxfInput} onPick={setDxf} />
          <FilePick label="Sheet set (PDF), optional" file={pdf} accept=".pdf,application/pdf" input={pdfInput} onPick={setPdf} />
        </div>
        <p className="mt-4 text-sm text-graphite">
          Plat reads the title block, the rooms on A-AREA, one elevation layout per facade, the material keynotes and the option
          layers. A DWG is opened by cloud AutoCAD first, which adds about ten seconds.
        </p>
        {error && <p role="alert" className="mt-6 border-l-4 border-ink bg-trace px-4 py-3">{error}</p>}
        <div className="mt-8 flex flex-wrap items-center gap-4 border-t border-poche pt-6">
          <button type="button" className={button} disabled={!dxf || !!busy} onClick={() => check()}>{busy || "Check the drawing"}</button>
        </div>
        <div className="mt-12">
          <h3 className="lettering text-xl font-semibold">No drawing handy? Try a sample</h3>
          <ul className="mt-2 flex flex-col gap-1.5">
            {SAMPLES.map((s) => (
              <li key={s.dxf}>
                <button type="button" disabled={!!busy} onClick={() => sample(s)} className={`${linkCls} disabled:text-graphite`}>{s.name}</button>
                <span className="text-graphite">, {s.note}</span>
              </li>
            ))}
          </ul>
        </div>
      </section>
    );
  }

  const f = a.facts;
  const preview = a.previews.find((p) => `${p.kind}-${p.key}` === view) ?? a.previews[0];
  const dups = a.similar.filter((s) => s.parts.plan >= DUP_THRESHOLD);

  // ---------------------------------------------------------------- 3. adding
  if (stages) {
    return (
      <section className="mt-10 max-w-3xl" aria-labelledby="adding">
        <h2 id="adding" className="lettering border-b border-ink pb-2 text-3xl font-semibold tracking-tight">
          {result ? (result.route === "library" ? `${form.plan_name} is in the library` : `${form.plan_name} is waiting in Needs review`) : `Adding ${form.plan_name}`}
        </h2>
        <ol className="mt-4" aria-live="polite">
          {stages.map((s) => <StageRow key={s.label} s={s} />)}
        </ol>
        {result && (
          <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link href={`/plans/${result.code}`} className={`${button} inline-flex items-center`}>Open the plan</Link>
            {result.route === "review" && <Link href="/plans/review" className={linkCls}>Needs review</Link>}
            {result.forma && <a href={result.forma} target="_blank" rel="noreferrer" className={linkCls}>Plan folder in Forma</a>}
            {stages[2]?.status === "failed" && (
              <button type="button" className={quiet} onClick={() => publish(result.code)}>Publish to Forma again</button>
            )}
            <button type="button" onClick={reset} className={linkCls}>Add another plan</button>
          </div>
        )}
        {stages.some((s) => s.status === "failed") && !result && (
          <button type="button" className={`${quiet} mt-6`} onClick={() => setStages(null)}>Back to the report</button>
        )}
      </section>
    );
  }

  // ---------------------------------------------------------------- 2. the report
  return (
    <div className="mt-10">
      <section aria-labelledby="outcome" className={`border-l-4 px-5 py-4 ${routed?.to === "library" ? "border-ink bg-trace" : "border-npblue bg-npblue/25"}`}>
        <div className="flex flex-wrap items-baseline justify-between gap-4">
          <h2 id="outcome" className="lettering text-3xl font-semibold tracking-tight">
            {routed?.to === "library" ? "Goes into the library" : "Goes to Needs review"}
          </h2>
          <ScoreScale score={score} />
        </div>
        {routed?.to === "library" ? (
          <p className="mt-1 text-graphite">No possible duplicate, and the drawing meets the standard. Renderings and the takeoff come next.</p>
        ) : (
          <ul className="mt-2 flex flex-col gap-1">{routed?.reasons.map((r) => <li key={r}>{r}</li>)}</ul>
        )}
        <p className="mt-2 text-sm text-graphite">{a.file.name}, {kb(a.file.bytes)}{a.sheets ? `; ${a.sheets.name}, ${kb(a.sheets.bytes)}` : "; no sheet set"}.{" "}
          <button type="button" onClick={reset} className={linkCls}>Start over</button>
        </p>
      </section>

      <div className="mt-10 grid gap-10 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]">
        <section aria-labelledby="previews" className="min-w-0">
          <h2 id="previews" className="lettering border-b border-ink pb-2 text-2xl font-semibold">From the drawing</h2>
          <div className="mt-4 flex flex-wrap gap-2" role="group" aria-label="Preview">
            {a.previews.map((p) => {
              const k = `${p.kind}-${p.key}`;
              return (
                <button key={k} type="button" aria-pressed={view === k} onClick={() => setView(k)}
                  className={`h-9 border px-3 text-sm ${view === k ? "border-ink bg-ink text-paper" : "border-poche hover:border-ink"}`}>{p.title}</button>
              );
            })}
          </div>
          {preview && (
            // eslint-disable-next-line @next/next/no-img-element -- an SVG drawn from the uploaded DXF
            <img src={svgUrl(preview.svg)} alt={`${preview.title}, drawn from the drawing`} className={`mt-4 w-full border border-poche bg-paper ${preview.kind === "plan" ? "max-h-[46rem] object-contain" : ""}`} />
          )}
          <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-4">
            {[
              ["Bedrooms", f.beds], ["Baths", `${f.baths_full}${f.baths_half ? `.${f.baths_half}` : ""}`], ["Stories", f.stories],
              ["Heated", `${f.heated_sf.toLocaleString("en-US")} sf`], ["Garage", f.garage_bays ? `${f.garage_bays}-car` : "None"],
              ["Footprint", `${f.footprint_w_ft}' x ${f.footprint_d_ft}'`], ["Roof", f.roof_pitch ?? "–"], ["Rooms", f.rooms.length],
            ].map(([k, v]) => (
              <div key={String(k)}><dt className="text-sm text-graphite">{k}</dt><dd className="lettering text-xl font-semibold">{v}</dd></div>
            ))}
          </dl>
          <h3 className="lettering mt-8 text-xl font-semibold">Facades</h3>
          <ul className="mt-2 flex flex-col gap-2">
            {f.facades.map((x) => (
              <li key={x.label} className="border-b border-poche/60 pb-2">
                <span className="font-semibold">{x.label}</span> {x.style || <span className="text-graphite">no style noted</span>}
                <span className="block text-sm text-graphite">{x.materials.map((m) => m.code).join(", ") || "No materials found"}</span>
              </li>
            ))}
          </ul>
          {f.options.length > 0 && <p className="mt-3 text-sm text-graphite">Options: {f.options.map((o) => o.label).join(", ")}</p>}
        </section>

        <section aria-labelledby="record" className="min-w-0">
          <h2 id="record" className="lettering border-b border-ink pb-2 text-2xl font-semibold">The record</h2>
          <div className="mt-5 grid grid-cols-2 gap-4">
            <label className={label}>Plan name<input className={field} value={form.plan_name} onChange={(e) => set("plan_name")(e.target.value)} /></label>
            <label className={label}>Plan code<input className={field} value={form.plan_code} onChange={(e) => set("plan_code")(e.target.value.trim())} /></label>
            <label className={label}>Division
              <select className={field} value={form.division} onChange={(e) => set("division")(e.target.value)}>
                <option value="">Pick a division</option>
                {divisions.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
              </select>
            </label>
            <label className={label}>Collection
              <input className={field} list="collections" value={form.collection} onChange={(e) => set("collection")(e.target.value)} />
              <datalist id="collections">{(collections[form.division] ?? []).map((c) => <option key={c} value={c} />)}</datalist>
            </label>
            <label className={label}>Archetype
              <select className={field} value={form.archetype} onChange={(e) => set("archetype")(e.target.value)}>
                <option value="">Not set</option>
                {archetypes.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <label className={label}>Product type
              <select className={field} value={form.product_type} onChange={(e) => set("product_type")(e.target.value)}>
                {PRODUCTS.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
              </select>
            </label>
            <label className={label}>Min lot width (ft)<input className={field} inputMode="numeric" value={form.min_lot_width_ft} onChange={(e) => set("min_lot_width_ft")(e.target.value.trim())} /></label>
            <label className={label}>Source<input className={field} value={form.source} placeholder="Architect, division or listing" onChange={(e) => set("source")(e.target.value)} /></label>
          </div>
          <p className="mt-2 text-sm text-graphite">Lot width suggested from the footprint with 4-foot side setbacks.</p>
          {blockers.length > 0 && (
            <ul role="alert" className="mt-5 border-l-4 border-ink bg-trace px-4 py-3">{blockers.map((b) => <li key={b}>{b}</li>)}</ul>
          )}
          <div className="mt-6 flex flex-wrap gap-3">
            <button type="button" className={button} disabled={blockers.length > 0} onClick={add}>
              {routed?.to === "library" ? "Add to the library" : "Add and send to Needs review"}
            </button>
            {!user && <a href="/api/auth/login?next=%2Fplans%2Fnew" className={`${quiet} inline-flex items-center`}>Sign in with Autodesk</a>}
          </div>

          <h2 className="lettering mt-12 border-b border-ink pb-2 text-2xl font-semibold">Standards report</h2>
          {AREAS.map(([area, name]) => {
            const cs = checks.filter((c) => c.area === area);
            const got = cs.reduce((s, c) => s + c.earned, 0), of = cs.reduce((s, c) => s + c.points, 0);
            return (
              <div key={area} className="mt-4">
                <h3 className="flex items-baseline justify-between text-sm text-graphite">
                  <span>{name}{area === "renderings" || area === "cost" ? ", after intake" : ""}</span>
                  <span className="lettering text-base font-semibold text-ink">{Math.round(got * 10) / 10} of {of}</span>
                </h3>
                <ul>
                  {cs.map((c) => (
                    <li key={c.code} className="flex gap-3 border-b border-poche/60 py-1.5">
                      <span aria-hidden className={`mt-1.5 h-3 w-3 shrink-0 border border-ink ${c.earned >= c.points ? "bg-ink" : c.earned > 0 ? "bg-poche" : "bg-paper"}`} />
                      <span className="min-w-0 flex-1">
                        {c.label}
                        {c.detail && <span className="block text-sm text-graphite">{c.detail}</span>}
                      </span>
                      <span className="shrink-0 text-sm text-graphite">{c.earned}/{c.points}</span>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}

          <h2 className="lettering mt-12 border-b border-ink pb-2 text-2xl font-semibold">Duplicate check</h2>
          <p className="mt-2 text-sm text-graphite">
            Floor plan compared with every plan in the library: footprint, heated area, program and room sizes. {pct(DUP_THRESHOLD)} or more is a possible duplicate.
            Exteriors are compared by materials until the facades are rendered.
          </p>
          <ul className="mt-3">
            {a.similar.slice(0, 4).map((s) => (
              <li key={s.code} className={`border-b border-poche/60 py-2 ${s.parts.plan >= DUP_THRESHOLD ? "font-medium" : ""}`}>
                <span className="flex items-baseline justify-between gap-3">
                  <Link href={`/plans/${s.code}`} className={linkCls} target="_blank">{s.name} {s.code}</Link>
                  <span className="lettering text-lg">{pct(s.parts.plan)}{s.parts.plan >= DUP_THRESHOLD && <span className="ml-2 bg-npblue px-1.5 py-0.5 text-sm font-normal">Possible duplicate</span>}</span>
                </span>
                <span className="block text-sm font-normal text-graphite">
                  {s.division}; footprint {pct(s.parts.footprint)}, area {pct(s.parts.area)}, program {pct(s.parts.program)}, rooms {pct(s.parts.rooms)}, materials {pct(s.parts.materials)}
                </span>
              </li>
            ))}
          </ul>
          {!dups.length && <p className="mt-2 text-sm">Nothing in the library has this floor plan.</p>}
        </section>
      </div>
    </div>
  );
}

function ScoreScale({ score }: { score: number }) {
  return (
    <span className="inline-flex items-center gap-3" title={`First score ${score} of 100`}>
      <span className="text-sm text-graphite">First score</span>
      <span className="relative h-2.5 w-40 border border-ink bg-paper" aria-hidden>
        <span className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${score}%` }} />
        <span className="absolute -inset-y-1 w-px bg-graphite" style={{ left: "85%" }} />
      </span>
      <span className="lettering text-2xl font-semibold">{score}</span>
      <span className="text-sm text-graphite">{band(score) === "complete" ? "Complete" : band(score) === "gaps" ? "Gaps" : "Incomplete"}</span>
    </span>
  );
}

function FilePick({ label: text, file, accept, input, onPick, required }: {
  label: string; file: File | null; accept: string; input: React.RefObject<HTMLInputElement | null>; onPick: (f: File | null) => void; required?: boolean;
}) {
  return (
    <label className="flex cursor-pointer flex-col gap-2 border border-dashed border-ink p-4 hover:bg-trace has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-npblue"
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); const d = e.dataTransfer.files?.[0]; if (d) onPick(d); }}>
      <span className="text-sm text-graphite">{text}</span>
      <span className="font-medium">{file ? `${file.name}, ${kb(file.size)}` : "Drop a file here or pick one"}</span>
      <input ref={input} type="file" accept={accept} required={required} className="sr-only" onChange={(e) => onPick(e.target.files?.[0] ?? null)} />
    </label>
  );
}

function StageRow({ s }: { s: Stage }) {
  const mark = {
    waiting: <span className="h-4 w-4 border border-poche" />,
    running: <span className="h-4 w-4 border border-ink bg-npblue motion-safe:animate-pulse" />,
    done: <span className="grid h-4 w-4 place-items-center bg-ink text-[10px] leading-none text-paper">✓</span>,
    failed: <span className="grid h-4 w-4 place-items-center border-2 border-ink text-[11px] font-bold leading-none">!</span>,
    skipped: <span className="h-4 w-4 border border-poche bg-trace" />,
  }[s.status];
  return (
    <li className="flex gap-4 border-b border-poche/60 py-3">
      <span className="mt-1 flex shrink-0" aria-hidden>{mark}</span>
      <span className="min-w-0">
        <span className={s.status === "waiting" ? "text-graphite" : "font-medium"}>{s.label}</span>
        {s.message && <span className="block text-sm text-graphite">{s.message}</span>}
      </span>
    </li>
  );
}
