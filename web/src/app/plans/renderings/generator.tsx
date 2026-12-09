"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { generate } from "./actions";

export type Job = { plan: string; name: string; facade: string; variant: "drawing" | "photo" };
type Row = Job & { state: "waiting" | "running" | "done" | "failed"; message?: string };
type Plan = { code: string; name: string; facades: string[] };

const VARIANT = { drawing: "from the drawing", photo: "from the listing image" };

/** Queues renderings and runs them one at a time (each takes 30 to 90 seconds), then refreshes the list. */
export function Generator({ plans, pilot, photoPlans, done, missing }: {
  plans: Plan[]; pilot: Job[]; photoPlans: string[]; done: string[]; missing: Job[];
}) {
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>(pilot.map((j) => done.includes(`${j.plan}/${j.facade}/${j.variant}`)
    ? { ...j, state: "done", message: "Already rendered" } : { ...j, state: "waiting" }));
  const [running, setRunning] = useState(false);
  const [plan, setPlan] = useState(plans[0]?.code ?? "");
  const p = plans.find((x) => x.code === plan);
  const [facade, setFacade] = useState(p?.facades[0] ?? "");
  const [variant, setVariant] = useState<"drawing" | "photo">("drawing");

  const patch = (i: number, v: Partial<Row>) => setRows((rs) => rs.map((r, k) => (k === i ? { ...r, ...v } : r)));
  async function run() {
    setRunning(true);
    const queue = rows.flatMap((r, i) => (r.state === "done" ? [] : [i]));
    let stop = false;
    // Four at a time: a quarter of the wait, still well inside the image model's rate limits (429s are retried).
    const worker = async () => {
      while (!stop && queue.length) {
        const i = queue.shift()!;
        patch(i, { state: "running", message: undefined });
        try {
          const r = await generate(rows[i].plan, rows[i].facade, rows[i].variant);
          patch(i, { state: r.ok ? "done" : "failed", message: r.message });
          if (!r.ok && /Sign in|limit|secret key|no quota|GEMINI_KEY/.test(r.message)) stop = true; // the rest would fail the same way
        } catch {
          patch(i, { state: "failed", message: "The request timed out or the server stopped it." });
        }
        router.refresh();
      }
    };
    await Promise.all([worker(), worker(), worker(), worker()]);
    setRunning(false);
  }
  const queueMissing = () => setRows((rs) => {
    const have = new Set(rs.filter((r) => r.state !== "failed").map((r) => `${r.plan}/${r.facade}/${r.variant}`));
    return [...rs, ...missing.filter((j) => !have.has(`${j.plan}/${j.facade}/${j.variant}`)).map((j) => ({ ...j, state: "waiting" as const }))];
  });
  const add = () => {
    if (!p || !facade) return;
    setRows((rs) => [...rs, { plan: p.code, name: p.name, facade, variant, state: "waiting" }]);
  };
  const pending = rows.filter((r) => r.state !== "done").length;

  return (
    <section className="mt-10 border border-ink bg-paper p-5 sm:p-6" aria-labelledby="gen">
      <h2 id="gen" className="lettering text-2xl font-semibold">Generate</h2>
      <p className="mt-1 text-sm text-graphite">
        Needs an Autodesk sign-in. Each rendering is checked against its drawing and redone once if it doesn&apos;t match.
      </p>
      {rows.length > 0 && (
        <ol className="mt-4 divide-y divide-poche border-y border-poche">
          {rows.map((r, i) => (
            <li key={i} className="grid gap-x-4 py-2 sm:grid-cols-[minmax(0,1fr)_10rem]">
              <span><span className="font-medium">{r.name} {r.plan}</span>, facade {r.facade}, {VARIANT[r.variant]}
                {r.message && <span className="block text-sm text-graphite">{r.message}</span>}</span>
              <span className={`text-sm ${r.state === "running" ? "font-semibold" : "text-graphite"}`} aria-live="polite">
                {{ waiting: "Waiting", running: "Rendering…", done: "Done", failed: "Didn't work" }[r.state]}
                {(r.state === "done" || r.state === "failed") && !running && (
                  <button type="button" onClick={() => patch(i, { state: "waiting", message: undefined })} className="ml-3 underline decoration-npblue decoration-2 underline-offset-4">
                    Render again
                  </button>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      <div className="mt-4 flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 text-sm text-graphite">Plan
          <select value={plan} onChange={(e) => { setPlan(e.target.value); setFacade(plans.find((x) => x.code === e.target.value)?.facades[0] ?? ""); setVariant("drawing"); }}
            className="h-10 border border-ink bg-paper px-2 text-ink">
            {plans.map((x) => <option key={x.code} value={x.code}>{x.name} {x.code}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-graphite">Facade
          <select value={facade} onChange={(e) => setFacade(e.target.value)} className="h-10 border border-ink bg-paper px-2 text-ink">
            {p?.facades.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </label>
        <label className="flex flex-col gap-1 text-sm text-graphite">Start from
          <select value={variant} onChange={(e) => setVariant(e.target.value as "drawing" | "photo")} className="h-10 border border-ink bg-paper px-2 text-ink">
            <option value="drawing">The drawing</option>
            {photoPlans.includes(plan) && <option value="photo">The listing image</option>}
          </select>
        </label>
        <button type="button" onClick={add} disabled={running} className="h-10 border border-ink px-4 font-medium hover:bg-trace disabled:text-poche">
          Add to the list
        </button>
        {missing.length > 0 && (
          <button type="button" onClick={queueMissing} disabled={running} className="h-10 border border-ink px-4 font-medium hover:bg-trace disabled:text-poche">
            {missing.length === 1 ? "Add the 1 facade without a rendering" : `Add all ${missing.length} facades without a rendering`}
          </button>
        )}
        <button type="button" onClick={run} disabled={running || pending === 0}
          className="h-10 bg-ink px-5 font-medium text-paper hover:bg-graphite disabled:bg-poche">
          {running ? "Rendering…" : `Generate ${pending} ${pending === 1 ? "rendering" : "renderings"}`}
        </button>
      </div>
    </section>
  );
}
