import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { readSession } from "@/lib/aps/session";
import {
  type CostUpdate, type FormaFile, type FormaVersion, type TakeoffInfo, type Template, getTakeoff, assetsFor, baths, beds, costRange, day, feet, garage, getApprovedRenderings, getForma, getLibrary, getTemplate, keeps, moneyRange, openIssues, shortDay, usedIn,
  sf, statusLabel, stories,
} from "@/lib/library";
import { link, Score, SectionTitle } from "../../ui";
import { DecideForm } from "../review/decide";
import { CostBreakdown } from "./cost";
import { StyleStrip } from "./styles";
import { CheckFormaButton, TakeoffButtons } from "./takeoff";

export const maxDuration = 300; // reading a takeoff package walks its types and items; a DWG version is read through cloud AutoCAD

export async function generateStaticParams() {
  const { templates } = await getLibrary();
  return templates.map((t) => ({ code: t.plan_code }));
}

export async function generateMetadata({ params }: PageProps<"/plans/[code]">): Promise<Metadata> {
  const t = await getTemplate((await params).code);
  return { title: t ? `${t.plan_name} ${t.plan_code}` : "Plan not found" };
}

/** 12.5 -> 12'-6" (to the inch), the way the drawings dimension rooms. */
const feetIn = (v: number) => {
  const inches = Math.round(v * 12);
  return `${Math.floor(inches / 12)}'-${inches % 12}"`;
};
const FORMA_ROLE: Record<string, string> = {
  plan_dwg: "Drawing", sheets_pdf: "Sheets (PDF)", takeoff: "Quantity takeoff (Excel)", other: "Plot style (CTB)",
};
const formaLabel = (f: FormaFile) => f.role === "plan_dwg" ? `Drawing (${f.name.split(".").pop()!.toUpperCase()})` : FORMA_ROLE[f.role] ?? f.name;
const kb = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);
const AREA: Record<string, string> = {
  drawings: "Drawings", standard: "Drawing standard", metadata: "Metadata", renderings: "Renderings", cost: "Cost",
};

export default async function TemplatePage({ params }: PageProps<"/plans/[code]">) {
  const t = await getTemplate((await params).code);
  if (!t) notFound();
  const assets = assetsFor(t);
  const renderings = (await getApprovedRenderings())[t.plan_code] ?? {};
  const forma = (await getForma())[t.plan_code];
  const footprint = t.footprint_ft.w && t.footprint_ft.d ? `${feetIn(Number(t.footprint_ft.w))} x ${feetIn(Number(t.footprint_ft.d))}` : "–";
  const cost = costRange(t);
  const schedule: [string, React.ReactNode][] = [
    ["Stories", stories(t)], ["Bedrooms", beds(t)], ["Bathrooms", baths(t)],
    ["Garage", `${garage(t)}${t.garage_load ? `, ${t.garage_load}-load` : ""}`],
    ["Heated area", `${sf(t.heated_sf)} sf`], ["Footprint", footprint], ["Minimum lot width", feet(t.min_lot_width_ft)],
    ["Cost to build", cost ? <a href="#cost" className={link}>{moneyRange(cost)}</a> : "No takeoff yet"],
    ["Used in", usedIn(t).join(", ") || "Not used yet"],
    ["Completeness", <a key="h" href="#health"><Score health={t.health} /></a>],
    ["Owner's suite", t.owner_suite ?? "–"], ["Foundation", t.foundation ?? "–"],
    ["Plate height", feet(t.plate_height_ft)], ["Roof", t.roof_pitch ?? "–"], ["Swings", t.swings.join(" and ")],
    ["Archetype", t.archetype ? `${t.archetype}, ${t.archetype_name}` : "–"],
  ];
  const heated = t.rooms.filter((r) => r.type !== "uncond");
  const plans = assets.plans ?? (assets.plan ? [{ level: 1, label: "Floor plan", ...assets.plan }] : []);
  const levelArea = (lv: number) => Math.round(heated.filter((r) => r.level === lv).reduce((s, r) => s + Number(r.area_sf), 0));
  const levels = [...new Set(t.rooms.map((r) => r.level))].sort();
  const titleBlock = (
    <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-3 border-b border-ink pb-4">
      <div>
        <p className="text-graphite">{[t.collection, `${t.division.name} (${t.division.code})`].filter(Boolean).join(", ")}</p>
        <h1 className="lettering mt-1 text-6xl font-semibold leading-none tracking-tight">{t.plan_name}</h1>
        <p className="lettering mt-2 text-xl">
          Plan {t.plan_code}, revision {t.revision}
          <span className="ml-3 bg-npblue px-2 py-0.5 text-base">{statusLabel[t.status]}</span>
        </p>
        {t.legacy && <p className="mt-2 text-sm text-graphite">Legacy import from a division archive.</p>}
      </div>
      <p className="lettering text-xl sm:text-right">
        {sf(t.heated_sf)} sf, {stories(t)}<br />
        {beds(t)} bedrooms, {baths(t)} baths, {t.garage_bays ? `${garage(t)} garage` : "no garage"}
      </p>
    </div>
  );
  const files = [...assets.files];
  const takeoff = forma?.files.find((f) => f.role === "takeoff");
  const measured = await getTakeoff(t.plan_code);
  const measuredLines = measured?.measured.length ?? 0;

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 sm:px-6">
      <Link href="/plans" className={`text-sm text-graphite ${link}`}>Plan Library</Link>
      <div className="mt-6">{titleBlock}</div>
      <StyleStrip t={t} elevations={assets.elevations} renderings={renderings} forma={forma?.renderings ?? {}} />
      <div className="mt-14 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          <section aria-labelledby="plan">
            <h2 id="plan" className="lettering border-b border-ink pb-2 text-2xl font-semibold">
              {plans.length > 1 ? "Floor plans" : "Floor plan"}{" "}
              <span className="font-normal text-graphite">{plans.map((p) => `A1.${p.level - 1}`).join(", ") || "A1.0"}</span>
            </h2>
            {plans.length ? (
              <div className={`mt-6 grid grid-cols-1 items-start gap-8 ${plans.length > 1 ? "sm:grid-cols-2" : ""}`}>
                {plans.map((p) => (
                  <figure key={p.src} className="min-w-0">
                    <Image src={p.src} width={p.w} height={p.h} alt={`${t.plan_name} ${p.label.toLowerCase()} plan`}
                      className="mx-auto h-auto max-h-[44rem] w-auto max-w-full object-contain" />
                    {plans.length > 1 && (
                      <figcaption className="lettering mt-3 border-t border-poche pt-2 text-lg">
                        {p.label} <span className="text-graphite">A1.{p.level - 1}, {sf(levelArea(p.level))} sf heated</span>
                      </figcaption>
                    )}
                  </figure>
                ))}
              </div>
            ) : (
              <p className="mt-4 text-graphite">No floor plan drawing yet.</p>
            )}
          </section>

          {t.cost && t.cost.facades.length > 0 && (
            <section className="mt-14 scroll-mt-6" id="cost" aria-labelledby="cost-title">
              <SectionTitle id="cost-title" aside={takeoff?.url
                ? <a href={takeoff.url} target="_blank" rel="noreferrer" className={link}>Takeoff in Forma (Excel)</a>
                : measuredLines ? <a href="#takeoff" className={link}>Measured in Forma Takeoff</a> : "Takeoff not in Forma yet"}>
                Cost to build
              </SectionTitle>
              <p className="mt-3 max-w-2xl text-graphite">
                Direct construction cost in {t.cost.basis}: quantities measured from the drawings
                {measuredLines ? `, ${measuredLines} of them checked in Forma Takeoff` : ""}, priced with{" "}
                {t.cost.unit_costs} unit costs. Land, overhead and margin are not included.
              </p>
              {forma?.cost_update && <CostUpdateNote u={forma.cost_update} />}
              <CostBreakdown cost={t.cost} sf={t.heated_sf} options={t.options.map((o) => ({ code: o.code, label: o.label }))}
                styles={Object.fromEntries(t.facades.map((f) => [f.label, f.style]))} />
            </section>
          )}

          <TakeoffSection code={t.plan_code} info={measured} />

          <HealthSection t={t} library={(await getLibrary()).templates} />

          <section className="mt-14" aria-labelledby="rooms">
            <h2 id="rooms" className="lettering border-b border-ink pb-2 text-2xl font-semibold">
              Room schedule <span className="font-normal text-graphite">{heated.length} heated rooms</span>
            </h2>
            <table className="mt-2 w-full text-left">
              <thead className="text-sm text-graphite">
                <tr className="border-b border-poche">
                  <th className="py-2 font-normal">Room</th>
                  <th className="py-2 font-normal">Size</th>
                  <th className="py-2 text-right font-normal">Area</th>
                </tr>
              </thead>
              {levels.map((lv) => (
                <tbody key={lv}>
                  {levels.length > 1 && (
                    <tr>
                      <th colSpan={3} scope="rowgroup" className="lettering pb-1 pt-5 text-lg font-semibold">
                        {lv === 1 ? "First floor" : "Second floor"}
                      </th>
                    </tr>
                  )}
                  {t.rooms.filter((r) => r.level === lv).map((r) => (
                    <tr key={r.id} className="border-b border-poche/60">
                      <td className="py-2">{r.name}{r.type === "uncond" && <span className="text-graphite"> (unheated)</span>}</td>
                      <td className="lettering py-2 text-lg">{r.w_ft && r.d_ft ? `${feetIn(Number(r.w_ft))} x ${feetIn(Number(r.d_ft))}` : "–"}</td>
                      <td className="lettering py-2 text-right text-lg">{sf(Math.round(Number(r.area_sf)))} sf</td>
                    </tr>
                  ))}
                </tbody>
              ))}
            </table>
          </section>

          {t.options.length > 0 && (
            <section className="mt-14" aria-labelledby="options">
              <h2 id="options" className="lettering border-b border-ink pb-2 text-2xl font-semibold">Options</h2>
              <ul className="mt-2">
                {t.options.map((o) => (
                  <li key={o.code} className="flex justify-between gap-4 border-b border-poche/60 py-2">
                    <span>{o.label}</span>
                    <span className="text-graphite">Layer {o.layer}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <dl className="border-t border-ink">
            {schedule.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[9rem_1fr] gap-3 border-b border-poche/60 py-2">
                <dt className="text-graphite">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>

          <h2 className="lettering mt-8 text-xl font-semibold">In Forma</h2>
          {forma?.folder?.url ? (
            <>
              <a href={forma.folder.url} target="_blank" rel="noreferrer"
                className="mt-2 flex h-11 w-full items-center justify-center bg-ink px-4 font-medium text-paper hover:bg-graphite">
                Open the plan folder in Forma
              </a>
              <ul className="mt-3 border-t border-ink">
                {forma.files.map((f) => (
                  <li key={f.name} className="border-b border-poche/60">
                    <a href={f.url ?? forma.folder!.url!} target="_blank" rel="noreferrer" className="flex justify-between gap-3 py-2 hover:bg-trace">
                      <span className="underline decoration-npblue decoration-2 underline-offset-4">{formaLabel(f)}</span>
                      <span className="text-right text-graphite">
                        version {f.version}
                        {f.role === "plan_dwg" && f.at && <span className="block text-sm">{shortDay(f.at)}{f.by ? `, ${f.by}` : ""}</span>}
                      </span>
                    </a>
                  </li>
                ))}
              </ul>
              <p className="mt-2 break-words text-sm text-graphite">{forma.folder.path}</p>
              {forma.latest && <LatestVersion v={forma.latest} />}
              <Suspense fallback={null}><CheckForma code={t.plan_code} /></Suspense>
            </>
          ) : (
            <p className="mt-2 border-t border-ink pt-2 text-graphite">Not in the plan library project yet. Publishing it is step 7 of Forma setup.</p>
          )}

          <h2 className="lettering mt-8 text-xl font-semibold">Files</h2>
          <ul className="mt-2 border-t border-ink">
            {files.map((f) => (
              <li key={f.href} className="border-b border-poche/60">
                <a href={f.href} download className="flex justify-between gap-3 py-2 hover:bg-trace">
                  <span className="underline decoration-npblue decoration-2 underline-offset-4">{f.label}</span>
                  <span className="text-graphite">{f.bytes ? kb(f.bytes) : ""}</span>
                </a>
              </li>
            ))}
            {!files.length && <li className="py-2 text-graphite">No files yet.</li>}
          </ul>
          <button type="button" disabled className="mt-5 h-11 w-full border border-poche text-graphite">
            Open in AutoCAD
          </button>
          <p className="mt-2 text-sm text-graphite">Opening and saving into a community comes with the AutoCAD plugin.</p>
          {t.public_reference?.url && (
            <p className="mt-6 text-sm text-graphite">
              Based on the public listing{t.public_reference.community ? ` at ${t.public_reference.community}` : ""}.{" "}
              <a href={t.public_reference.url} className={link} target="_blank" rel="noreferrer">View listing</a>
            </p>
          )}
        </aside>
      </div>
    </main>
  );
}

function HealthSection({ t, library }: { t: Template; library: Template[] }) {
  const h = t.health;
  const issues = openIssues(t);
  const byCode = new Map(library.map((x) => [x.plan_code, x]));
  const others = issues.filter((f) => f.rule === "DUP-CANDIDATE" && f.details.other_code && byCode.has(f.details.other_code))
    .map((f) => ({ code: f.details.other_code!, name: f.details.other_name ?? f.details.other_code!,
                   keepThis: keeps(t, byCode.get(f.details.other_code!)!) }));
  const looks = (t.findings ?? []).filter((f) => f.rule === "ELEV-LOOKALIKE");
  return (
    <section className="mt-14 scroll-mt-6" id="health" aria-labelledby="health-title">
      <SectionTitle id="health-title" aside={h ? `Audited ${day(h.checked_at)}` : undefined}>Library health</SectionTitle>
      {!h ? <p className="mt-3 text-graphite">Not audited yet.</p> : (
        <div className="mt-4 grid gap-8 md:grid-cols-2">
          <div>
            <Score health={h} />
            <table className="mt-4 w-full text-left">
              <tbody>
                {h.areas.map((a) => (
                  <tr key={a.area} className="border-b border-poche/60">
                    <th scope="row" className="py-2 font-normal">{AREA[a.area] ?? a.area}</th>
                    <td className="w-32 py-2">
                      <span className="relative block h-2 border border-ink" aria-hidden>
                        <span className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${(a.earned / a.points) * 100}%` }} />
                      </span>
                    </td>
                    <td className="lettering w-20 py-2 text-right text-lg">{Number(a.earned)} / {Number(a.points)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div>
            <h3 className="lettering text-lg font-semibold">What is missing</h3>
            {h.missing.length ? (
              <ul className="mt-2">
                {h.missing.map((m) => (
                  <li key={m.code} className="border-b border-poche/60 py-2">
                    {m.label} <span className="lettering text-graphite">−{Number(m.missing)}</span>
                    {m.detail && <span className="block text-sm text-graphite">{m.detail}</span>}
                  </li>
                ))}
              </ul>
            ) : <p className="mt-2 text-graphite">Nothing.</p>}
          </div>
        </div>
      )}
      {(t.similar?.length ?? 0) > 0 && (
        <>
          <h3 className="lettering mt-8 text-lg font-semibold">Similar plans</h3>
          <ul className="mt-2">
            {t.similar!.map((s) => {
              const same = (s.parts.plan ?? 0) >= 0.92;
              const look = (s.parts.elevation ?? 0) >= 0.9;
              return (
                <li key={s.code} className="flex flex-wrap items-baseline justify-between gap-x-4 border-b border-poche/60 py-2">
                  <span>
                    <Link href={`/plans/${s.code}`} className={link}>{s.name} {s.code}</Link>{" "}
                    <span className="text-graphite">{s.division}</span>
                    {t.revision_of === s.code && <span className="ml-2 text-sm text-graphite">earlier plan this one revises</span>}
                  </span>
                  <span className="text-sm text-graphite">
                    floor plan {Math.round((s.parts.plan ?? 0) * 100)}%, exterior {Math.round((s.parts.exterior ?? 0) * 100)}%
                    {same && <span className="ml-2 bg-npblue px-1.5 py-0.5 text-ink">Same base plan</span>}
                    {!same && look && <span className="ml-2 border border-ink px-1.5 py-0.5 text-ink">Looks alike</span>}
                  </span>
                </li>
              );
            })}
          </ul>
          {looks.length > 0 && (
            <p className="mt-2 text-sm text-graphite">Look-alike exteriors should not sit next to each other on a street.</p>
          )}
        </>
      )}
      {(t.decisions?.length ?? 0) > 0 && (
        <>
          <h3 className="lettering mt-8 text-lg font-semibold">Decisions</h3>
          <ul className="mt-2">
            {t.decisions!.map((d, i) => (
              <li key={i} className="border-b border-poche/60 py-2">
                {{ complete: "Complete", keep_both: "Keep both", merge: "Merge", retire: "Retire" }[d.decision]}
                {d.other && <span> with {d.other}</span>}
                <span className="text-graphite">, {d.by ?? "someone"}, {day(d.at)}</span>
                {d.note && <span className="block text-sm text-graphite">{d.note}</span>}
              </li>
            ))}
          </ul>
        </>
      )}
      {(t.tasks?.filter((x) => x.status === "open").length ?? 0) > 0 && (
        <>
          <h3 className="lettering mt-8 text-lg font-semibold">Open tasks</h3>
          <ul className="mt-2">
            {t.tasks!.filter((x) => x.status === "open").map((x, i) => (
              <li key={i} className="flex justify-between gap-4 border-b border-poche/60 py-2">
                <span>{x.label}</span>
                <span className="shrink-0 text-sm text-graphite">{x.owner ?? "Unassigned"}{x.due ? `, due ${day(x.due)}` : ""}</span>
              </li>
            ))}
          </ul>
        </>
      )}
      {issues.length > 0 && (
        <div className="mt-8 max-w-xl border border-ink p-4">
          <h3 className="lettering text-lg font-semibold">Needs a decision</h3>
          <ul className="mt-1 text-sm text-graphite">
            {issues.map((f, i) => <li key={i}>{f.message}</li>)}
          </ul>
          <DecideForm plan={t.plan_code} name={t.plan_name} others={others}
            canComplete={issues.some((f) => f.rule === "GAPS" || f.rule === "INCOMPLETE")} />
        </div>
      )}
    </section>
  );
}

const qtyFmt = (n: number) => Math.round(n).toLocaleString("en-US");

/** The plan's package in Forma Takeoff: set it up, read the estimator's quantities back, compare with the generated ones. */
function TakeoffSection({ code, info }: { code: string; info: TakeoffInfo | null }) {
  const tk = info?.takeoff ?? {};
  const measured = info?.measured ?? [];
  return (
    <section className="mt-14 scroll-mt-6" id="takeoff" aria-labelledby="takeoff-title">
      <SectionTitle id="takeoff-title" aside={tk.url ? <a href={tk.url} target="_blank" rel="noreferrer" className={link}>Package {tk.package_name} in Forma Takeoff</a> : undefined}>
        Forma Takeoff
      </SectionTitle>
      <p className="mt-3 max-w-3xl text-graphite">
        {tk.package_id
          ? <>Estimators measure the sheets in Forma Takeoff with types classified by Plat&apos;s cost items. Reading the package
              back compares each measurement with the quantity Plat took from the drawing and puts the measured one in the cost:
              a floor plan measurement replaces the whole line; an elevation shows only the front, so it replaces the front part
              and the generated sides and rear stay. Options come from the type name (OPT-...).</>
          : <>Publishes Plat&apos;s cost items to the plan library project as a classification and creates this plan&apos;s takeoff
              package, ready for an estimator to measure its sheets.</>}
      </p>
      <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2">
        <Suspense fallback={null}><TakeoffControls code={code} ready={Boolean(tk.package_id)} /></Suspense>
        {tk.synced_at && <span className="text-sm text-graphite">Read {day(tk.synced_at)}: {tk.items ?? 0} takeoff items in {tk.types ?? 0} types</span>}
      </div>
      {measured.length > 0 && (
        <div className="mt-5 overflow-x-auto">
          <table className="w-full min-w-[44rem] text-left">
            <thead className="text-sm text-graphite">
              <tr className="border-b border-ink">
                {["Cost item", "Measured on", "Measured", "From the drawing", "Difference", "In the cost"].map((h, i) => (
                  <th key={h} scope="col" className={`py-2 font-normal ${i > 1 ? "pl-4 text-right" : "pr-3"}`}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {measured.map((m) => {
                const value = m.measured ?? m.qty;
                const diff = m.compare ? (value - m.compare) / m.compare : null;
                const front = m.scope === "front";
                return (
                  <tr key={`${m.item}-${m.facade}-${m.option}`} className="border-b border-poche/60 align-top">
                    <td className="py-2 pr-3">{m.description}</td>
                    <td className="py-2 pr-3 text-graphite">
                      {front ? `Facade ${m.facade}, front elevation` : m.option || (m.facade ? `Facade ${m.facade}` : "Floor plan")}
                    </td>
                    <td className="py-2 pl-4 text-right">{qtyFmt(value)} {m.unit}</td>
                    <td className="py-2 pl-4 text-right text-graphite">{m.compare != null ? `${qtyFmt(m.compare)} ${m.unit}` : "None"}</td>
                    <td className={`py-2 pl-4 text-right ${diff != null && Math.abs(diff) > 0.1 ? "font-semibold" : "text-graphite"}`}>
                      {diff == null ? "–" : `${diff > 0 ? "+" : ""}${Math.round(diff * 100)}%`}
                    </td>
                    <td className="py-2 pl-4 text-right">
                      {qtyFmt(m.qty)} {m.unit}
                      {front && <span className="block text-sm text-graphite">with the generated sides and rear</span>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {(tk.skipped?.length ?? 0) > 0 && (
        <p className="mt-3 text-sm text-graphite">
          Left out: {tk.skipped!.map((x) => `${x.item}${x.facade ? ` (Facade ${x.facade})` : ""}, ${x.why}`).join("; ")}.
        </p>
      )}
    </section>
  );
}

async function TakeoffControls({ code, ready }: { code: string; ready: boolean }) {
  const session = await readSession();
  return <TakeoffButtons code={code} ready={ready} signedIn={Boolean(session)} />;
}

/** What the latest version saved in Forma changed, as Plat read it. */
function LatestVersion({ v }: { v: FormaVersion }) {
  const n = (x: string | number | null, unit?: string) => x == null ? "–" : unit === "sf" ? `${Number(x).toLocaleString("en-US")} sf` : `${x}${unit ? ` ${unit}` : ""}`;
  return (
    <div className="mt-3 border-l-4 border-ink bg-trace px-3 py-2 text-sm">
      <p className="font-semibold">Version {v.number} saved in Forma {shortDay(v.at)}{v.by ? ` by ${v.by}` : ""}</p>
      {v.read_error ? <p>Not read: {v.read_error}</p>
        : v.changes.length ? (
          <ul className="mt-1">{v.changes.map((c) => <li key={c.field}>{c.field}: {n(c.from, c.unit)} → {n(c.to, c.unit)}</li>)}</ul>
        ) : <p>Area, rooms and program unchanged.</p>}
      {v.models_behind > 0 && <p className="mt-1">{v.models_behind} community model{v.models_behind === 1 ? "" : "s"} built from an earlier version.</p>}
    </div>
  );
}

/** A price or quantity someone changed in a takeoff workbook in Forma, and what it repriced. */
function CostUpdateNote({ u }: { u: CostUpdate }) {
  const money = (x: number) => `$${Number(x).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const qty = (x: number) => Number(x).toLocaleString("en-US", { maximumFractionDigits: 2 });
  return (
    <div className="mt-4 max-w-2xl border-l-4 border-ink bg-trace px-3 py-2 text-sm">
      <p className="font-semibold">
        {u.source ? `Takeoff edited in Forma ${shortDay(u.at)}${u.by ? ` by ${u.by}` : ""} (version ${u.number})`
          : `Repriced ${shortDay(u.at)}: ${u.by ?? "someone"} changed a price in ${u.plan}'s takeoff in Forma`}
      </p>
      <ul className="mt-1">
        {u.prices.map((p) => (
          <li key={p.item}>
            {p.description}: {money(p.from[0])}–{money(p.from[1])} → {money(p.to[0])}–{money(p.to[1])} per {p.unit}, every {u.division} plan
          </li>
        ))}
        {u.quantities.map((q) => (
          <li key={`${q.item}${q.facade}${q.option}`}>
            {q.description}{q.facade ? `, facade ${q.facade}` : ""}{q.option ? `, ${q.option}` : ""}: {qty(q.from)} → {qty(q.to)} {q.unit}
          </li>
        ))}
      </ul>
      {u.prices.length > 0 && (
        <p className="mt-1">{u.plans} {u.division} plan{u.plans === 1 ? "" : "s"} repriced; their takeoff workbooks in Forma got new versions.</p>
      )}
    </div>
  );
}

async function CheckForma({ code }: { code: string }) {
  const session = await readSession();
  return <CheckFormaButton code={code} signedIn={Boolean(session)} />;
}
