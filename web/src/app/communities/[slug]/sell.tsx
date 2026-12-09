"use client";

/* eslint-disable @next/next/no-img-element -- elevation and rendering images come from storage at their own sizes */
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { OpenLot } from "@/lib/library";
import { fileLotInForma, placeInBuild, sellLot } from "./actions";

export type SellModel = {
  plan_code: string; plan_name: string; min_lot_width: number | null; beds: number; heated_sf: number;
  facades: { label: string; style: string; img: string | null }[]; options: { code: string; label: string }[];
};
type Stage = { label: string; status: "waiting" | "running" | "done" | "failed" | "skipped"; message?: string };

const button = "inline-flex h-11 items-center bg-ink px-5 font-medium text-paper hover:bg-graphite disabled:bg-poche disabled:text-graphite";
const quiet = "h-9 border border-ink px-3 text-sm hover:bg-trace disabled:border-poche disabled:text-graphite";
const link = "underline decoration-npblue decoration-2 underline-offset-4 hover:decoration-ink";
const choice = (on: boolean) => `border px-3 py-2 text-left text-sm ${on ? "border-ink bg-npblue/40 outline outline-2 outline-ink" : "border-poche hover:border-ink"}`;

export function SellLots({ slug, lots, models, signedIn, inForma }: {
  slug: string; lots: OpenLot[]; models: SellModel[]; signedIn: boolean; inForma: boolean;
}) {
  const router = useRouter();
  const [lot, setLot] = useState<OpenLot | null>(null);
  const [plan, setPlan] = useState<string>("");
  const [facade, setFacade] = useState<string>("");
  const [swing, setSwing] = useState<"L" | "R">("L");
  const [options, setOptions] = useState<string[]>([]);
  const [stages, setStages] = useState<Stage[] | null>(null);
  const [plot, setPlot] = useState<string | null>(null);

  const m = models.find((x) => x.plan_code === plan);
  const fits = (x: SellModel) => !x.min_lot_width || !lot?.lot_width || Number(lot.lot_width) >= Number(x.min_lot_width);
  const pick = (l: OpenLot) => {
    setLot(l); setStages(null); setPlot(null); setOptions([]);
    const first = models.find((x) => !x.min_lot_width || !l.lot_width || Number(l.lot_width) >= Number(x.min_lot_width));
    setPlan(first?.plan_code ?? ""); setFacade(first?.facades[0]?.label ?? "");
    setTimeout(() => document.getElementById("sell-panel")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
  };
  const running = stages?.some((s) => s.status === "running");

  async function sell() {
    if (!lot || !m || !facade) return;
    const list: Stage[] = [
      { label: "Generate the lot plan and record the sale", status: "running" },
      { label: "File it in the lot's folder in Forma", status: inForma ? "waiting" : "skipped", message: inForma ? undefined : "The community isn't in Forma." },
      { label: "Give the home a location and an asset in Forma Build", status: inForma ? "waiting" : "skipped" },
    ];
    const set = (i: number, s: Partial<Stage>) => { list[i] = { ...list[i], ...s }; setStages([...list]); };
    setStages([...list]);
    const r = await sellLot(slug, { phase: lot.phase, block: lot.block, lot: lot.lot, plan_code: m.plan_code, facade, swing, options })
      .catch((e: Error) => ({ ok: false, message: e.message, key: undefined, files: undefined }));
    if (!r.ok || !r.key) { set(0, { status: "failed", message: r.message }); return; }
    set(0, { status: "done", message: r.message });
    setPlot(r.files?.find((f) => f.kind === "plot_png")?.url ?? null);
    if (inForma) {
      set(1, { status: "running" });
      const f = await fileLotInForma(slug, r.key).catch((e: Error) => ({ ok: false, message: e.message }));
      set(1, { status: f.ok ? "done" : "failed", message: f.message });
      set(2, { status: "running" });
      const b = await placeInBuild(slug, r.key).catch((e: Error) => ({ ok: false, message: e.message }));
      set(2, { status: b.ok ? "done" : "failed", message: b.message });
    }
    router.refresh();
  }

  if (!lots.length) return null;
  return (
    <section className="mt-12" aria-labelledby="open-lots">
      <h2 id="open-lots" className="lettering border-b border-ink pb-2 text-2xl font-semibold">
        Open lots <span className="font-normal text-graphite">{lots.length} for sale</span>
      </h2>
      <p className="mt-3 max-w-3xl text-graphite">
        Selling a lot here generates its lot plan from the community model (swing, facade, options, plot plan), files it in the
        lot&apos;s folder in Forma and gives the home a location and an asset in Forma Build. A showcase: sales usually live in the
        builder&apos;s own systems, which would call the same steps.
      </p>
      <div className="mt-4 overflow-x-auto">
        <table className="w-full min-w-[36rem] table-fixed text-left">
          <colgroup><col className="w-[12%]" /><col className="w-[44%]" /><col className="w-[24%]" /><col className="w-[20%]" /></colgroup>
          <thead className="text-sm text-graphite">
            <tr className="border-b border-ink">
              {["Lot", "Address", "Lot size", ""].map((h, i) => <th key={i} scope="col" className="py-2 pr-3 font-normal">{h}</th>)}
            </tr>
          </thead>
          <tbody>
            {lots.map((l) => {
              const on = lot && l.phase === lot.phase && l.block === lot.block && l.lot === lot.lot;
              return (
                <tr key={`${l.phase}-${l.block}-${l.lot}`} className={`border-b border-poche/60 ${on ? "bg-trace" : ""}`}>
                  <td className="py-2 pr-3 font-semibold">{l.block}-{l.lot}</td>
                  <td className="py-2 pr-3">{l.address ?? "–"}</td>
                  <td className="py-2 pr-3">{l.lot_width ? `${Number(l.lot_width)}' x ${Number(l.lot_depth)}'` : "–"}</td>
                  <td className="py-2 text-right">
                    <button type="button" className={quiet} disabled={!!running} onClick={() => pick(l)} aria-pressed={!!on}>
                      {on ? "Selected" : "Sell"}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {lot && (
        <div id="sell-panel" className="mt-6 scroll-mt-6 border border-ink p-4 sm:p-6" aria-live="polite">
          <h3 className="lettering text-2xl font-semibold">
            Sell lot {lot.block}-{lot.lot} <span className="font-normal text-graphite">{lot.address}, {Number(lot.lot_width)}&apos; wide</span>
          </h3>
          {!stages ? (
            <>
              <fieldset className="mt-5">
                <legend className="text-sm text-graphite">Plan</legend>
                <div className="mt-2 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                  {models.map((x) => (
                    <button key={x.plan_code} type="button" disabled={!fits(x)} aria-pressed={plan === x.plan_code}
                      onClick={() => { setPlan(x.plan_code); setFacade(x.facades[0]?.label ?? ""); setOptions([]); }}
                      className={`${choice(plan === x.plan_code)} disabled:opacity-40`}>
                      {x.facades[0]?.img && <img src={x.facades[0].img} alt="" className="mb-2 aspect-[2/1] w-full object-cover" />}
                      <span className="lettering block text-lg font-semibold">{x.plan_name} <span className="font-normal text-graphite">{x.plan_code}</span></span>
                      <span className="block text-graphite">{x.beds} beds, {x.heated_sf.toLocaleString("en-US")} sf</span>
                      {!fits(x) && <span className="block text-graphite">Needs a {Number(x.min_lot_width)}&apos; lot</span>}
                    </button>
                  ))}
                </div>
              </fieldset>
              {m && (
                <div className="mt-5 grid gap-5 lg:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                  <fieldset>
                    <legend className="text-sm text-graphite">Facade</legend>
                    <div className="mt-2 grid grid-cols-2 gap-3 sm:grid-cols-3">
                      {m.facades.map((f) => (
                        <button key={f.label} type="button" aria-pressed={facade === f.label} onClick={() => setFacade(f.label)} className={choice(facade === f.label)}>
                          {f.img && <img src={f.img} alt="" className={`mb-2 aspect-[2/1] w-full object-cover ${swing === "R" ? "-scale-x-100" : ""}`} />}
                          <span className="font-semibold">{f.label}</span> <span className="text-graphite">{f.style}</span>
                        </button>
                      ))}
                    </div>
                  </fieldset>
                  <div className="flex flex-col gap-5">
                    <fieldset>
                      <legend className="text-sm text-graphite">Swing (garage side)</legend>
                      <div className="mt-2 flex gap-3">
                        {(["L", "R"] as const).map((s) => (
                          <button key={s} type="button" aria-pressed={swing === s} onClick={() => setSwing(s)} className={`${choice(swing === s)} flex-1`}>
                            {s === "L" ? "Left (as drawn)" : "Right (mirrored)"}
                          </button>
                        ))}
                      </div>
                    </fieldset>
                    <fieldset>
                      <legend className="text-sm text-graphite">Options the buyer picked</legend>
                      {m.options.length ? m.options.map((o) => (
                        <label key={o.code} className="mt-2 flex items-start gap-2">
                          <input type="checkbox" className="mt-1 h-4 w-4 accent-ink" checked={options.includes(o.code)}
                            onChange={(e) => setOptions((v) => (e.target.checked ? [...v, o.code] : v.filter((x) => x !== o.code)))} />
                          <span>{o.label}</span>
                        </label>
                      )) : <p className="mt-2 text-graphite">This plan has no options.</p>}
                    </fieldset>
                  </div>
                </div>
              )}
              <div className="mt-6 flex flex-wrap items-center gap-4 border-t border-poche pt-5">
                <button type="button" className={button} disabled={!m || !facade || !signedIn} onClick={sell}>
                  Sell lot {lot.block}-{lot.lot}
                </button>
                {!signedIn && <a href={`/api/auth/login?next=${encodeURIComponent(`/communities/${slug}`)}`} className={link}>Sign in with Autodesk to sell</a>}
                <button type="button" className={link} onClick={() => setLot(null)}>Cancel</button>
              </div>
            </>
          ) : (
            <div className="mt-4 grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
              <ol>
                {stages.map((s) => (
                  <li key={s.label} className="flex gap-3 border-b border-poche/60 py-3 last:border-b-0">
                    <span aria-hidden className={`mt-1 inline-block h-3.5 w-3.5 shrink-0 border border-ink ${s.status === "done" ? "bg-ink" : s.status === "running" ? "animate-pulse bg-npblue" : s.status === "failed" ? "bg-paper outline outline-2 outline-ink" : "bg-paper"}`} />
                    <span>
                      <span className="block">{s.label}{s.status === "running" ? "…" : ""}</span>
                      {s.message && <span className={`block text-sm ${s.status === "failed" ? "font-semibold" : "text-graphite"}`}>{s.message}</span>}
                    </span>
                  </li>
                ))}
              </ol>
              {plot && (
                <figure>
                  <img src={plot} alt={`Plot plan of lot ${lot.block}-${lot.lot}`} className="w-full border border-poche" />
                  <figcaption className="mt-1 text-sm text-graphite">A0.1 Plot Plan, generated for this lot</figcaption>
                </figure>
              )}
              {!running && (
                <div className="flex flex-wrap gap-4 lg:col-span-2">
                  <button type="button" className={quiet} onClick={() => { setLot(null); setStages(null); }}>Done</button>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
