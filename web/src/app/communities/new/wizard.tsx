"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  type CommunityForm, type Step, loadOptions, runCreateProject, runFinish, runFolders, runModels, runPicture,
  runProjectReady, saveCommunity,
} from "./actions";

export type PlanChoice = {
  code: string; name: string; division: string; collection: string | null; beds: string; baths: string; sf: number;
  stories: number; lot: number | null; image: string | null; elevation: string | null; inForma: boolean; review: boolean;
};
export type Division = { code: string; name: string; state: string | null };
export type Prefill = Omit<CommunityForm, "id"> & {
  id: string; slug: string; hub: string | null; project: string | null; forma_url: string | null;
  picture_url: string | null; stage: string | null;
};
type Hub = { id: string; name: string; templates: { id: string; name: string }[]; error?: string };

const button = "h-11 shrink-0 bg-ink px-5 font-medium text-paper hover:bg-graphite disabled:bg-poche disabled:text-graphite";
const quiet = "h-11 shrink-0 border border-ink px-5 hover:bg-trace disabled:border-poche disabled:text-graphite";
const field = "h-11 w-full border border-ink bg-paper px-3 text-ink";
const label = "flex flex-col gap-1 text-sm text-graphite";
const linkCls = "underline decoration-npblue decoration-2 underline-offset-4 hover:decoration-ink";
const DRAFT = "plat-onboard-draft";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const guid = (project: string) => project.replace(/^b\./, "");
const formaLink = (project: string) => `https://acc.autodesk.com/docs/files/projects/${guid(project)}`;

const STEPS = ["Community", "Models", "Forma project", "Onboard"] as const;

type StageKey = "save" | "project" | "ready" | "folders" | "models" | "picture" | "finish";
type StageState = { status: "waiting" | "running" | "done" | "failed" | "skipped"; message?: string };
const STAGES: { key: StageKey; label: string }[] = [
  { key: "save", label: "Save the community in Plat" },
  { key: "project", label: "Create the Forma project" },
  { key: "ready", label: "Wait for Forma to open the project's Docs" },
  { key: "folders", label: "Create the folders and custom attributes" },
  { key: "models", label: "Copy the models from the plan library" },
  { key: "picture", label: "Paint a picture of the community" },
  { key: "finish", label: "Add it to Communities" },
];

const emptyForm = (): CommunityForm => ({
  name: "", code: "", division: "", address_line: "", city: "", state: "", postal_code: "", latitude: "", longitude: "",
  lots_planned: "", models: [], project_name: "",
});

const suggestCode = (name: string) => {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  if (words.length === 1) return words[0].slice(0, 4);
  return (words.slice(0, -1).map((w) => w[0]).join("") + words.at(-1)!.slice(0, 3)).slice(0, 6);
};

export function Wizard({ plans, divisions, states, takenCodes, prefill, homeHub, user }: {
  plans: PlanChoice[]; divisions: Division[]; states: { code: string; name: string }[]; takenCodes: string[];
  prefill: Prefill | null; homeHub: string | null; user: string | null;
}) {
  const [step, setStep] = useState(0);
  const [form, setForm] = useState<CommunityForm>(() => (prefill ? { ...prefill } : emptyForm()));
  const [codeTouched, setCodeTouched] = useState(Boolean(prefill?.code));
  const [hubs, setHubs] = useState<Hub[] | null>(null);
  const [hubError, setHubError] = useState("");
  const [hub, setHub] = useState(prefill?.hub ?? "");
  const [template, setTemplate] = useState("");
  const [stages, setStages] = useState<Record<StageKey, StageState>>(
    () => Object.fromEntries(STAGES.map((s) => [s.key, { status: "waiting" }])) as Record<StageKey, StageState>);
  const [running, setRunning] = useState(false);
  const [failedAt, setFailedAt] = useState<number | null>(null);
  const [result, setResult] = useState<{ slug: string; project: string | null; picture: string | null } | null>(null);
  const idRef = useRef<string | null>(prefill?.id ?? null);
  const slugRef = useRef<string | null>(prefill?.slug ?? null);
  const projectRef = useRef<string | null>(prefill?.project ?? null); // for the async run
  const [project, setProject] = useState<string | null>(prefill?.project ?? null); // for rendering
  const pictureRef = useRef<string | null>(prefill?.picture_url ?? null);

  // Restore an unfinished form after the Autodesk sign-in round trip (per browser only; the database is the record).
  useEffect(() => {
    try {
      const d = JSON.parse(localStorage.getItem(DRAFT) ?? "null") as { from: string; form: CommunityForm; step: number } | null;
      if (d && d.from === (prefill?.slug ?? "")) {
        /* eslint-disable react-hooks/set-state-in-effect */
        setForm(d.form);
        setCodeTouched(Boolean(d.form.code));
        setStep(Math.min(d.step, 2));
        /* eslint-enable react-hooks/set-state-in-effect */
      }
    } catch { /* storage blocked: start fresh */ }
  }, [prefill?.slug]);
  useEffect(() => {
    if (result) return;
    try { localStorage.setItem(DRAFT, JSON.stringify({ from: prefill?.slug ?? "", form, step })); } catch { /* ignore */ }
  }, [form, step, prefill?.slug, result]);

  const set = (k: keyof CommunityForm) => (v: string) => setForm((f) => {
    const next = { ...f, [k]: v };
    if (k === "name" && !codeTouched) next.code = suggestCode(v);
    if (k === "division" && !f.state) next.state = divisions.find((d) => d.code === v)?.state ?? "";
    return next;
  });

  // ---------------------------------------------------------------- validation per step
  const problems = useMemo(() => {
    const p: string[][] = [[], [], []];
    const code = form.code.trim().toUpperCase();
    if (form.name.trim().length < 3) p[0].push("Give the community a name.");
    if (!/^[A-Z0-9]{3,6}$/.test(code)) p[0].push("The code is 3 to 6 letters or digits.");
    else if (takenCodes.includes(code)) p[0].push(`Another community already uses the code ${code}.`);
    if (!form.division) p[0].push("Pick the division.");
    if (!form.state) p[0].push("Pick the state.");
    if (form.lots_planned && !/^\d{1,5}$/.test(form.lots_planned)) p[0].push("Planned lots is a whole number.");
    for (const v of [form.latitude, form.longitude]) {
      if (v && !/^-?\d{1,3}(\.\d+)?$/.test(v)) { p[0].push("Latitude and longitude are decimal degrees, like 30.0972 and -95.6161."); break; }
    }
    if (!form.models.length) p[1].push("Pick at least one model.");
    if (!user) p[2].push("Sign in with Autodesk to create the project.");
    else if (!project && !hub) p[2].push("Pick the hub for the project.");
    return p;
  }, [form, takenCodes, user, hub, project]);

  const division = divisions.find((d) => d.code === form.division);
  const projectName = form.project_name.trim() || `Plat - ${form.name.trim() || "Community"} - ${form.state || "ST"}`;
  const picked = form.models.map((c) => plans.find((p) => p.code === c)).filter(Boolean) as PlanChoice[];
  const started = running || failedAt !== null || result !== null;

  // ---------------------------------------------------------------- Forma options
  useEffect(() => {
    if (step !== 2 || !user || hubs || project) return;
    let live = true;
    loadOptions().then((r) => {
      if (!live) return;
      if (!r.ok) { setHubError(r.message); return; }
      const list = (r.summary?.hubs as Hub[] | undefined) ?? [];
      setHubs(list);
      const h = list.find((x) => x.id === hub) ?? list.find((x) => x.id === homeHub) ?? list[0];
      if (h) {
        setHub(h.id);
        setTemplate(h.templates.find((t) => /community template/i.test(t.name))?.id ?? "");
      }
    });
    return () => { live = false; };
  }, [step, user, hubs, hub, homeHub, project]);
  const currentHub = hubs?.find((h) => h.id === hub);

  // ---------------------------------------------------------------- the run
  const mark = (k: StageKey, s: StageState) => setStages((all) => ({ ...all, [k]: s }));

  async function stage(k: StageKey): Promise<StageState> {
    const id = idRef.current;
    const fail = (r: Step): StageState => ({ status: "failed", message: r.message });
    if (k === "save") {
      const r = await saveCommunity({ ...form, id: id ?? undefined, project_name: projectName });
      if (!r.ok || !r.id) return fail(r);
      idRef.current = r.id;
      slugRef.current = r.slug ?? null;
      return { status: "done", message: `${form.name.trim()} with ${picked.length} ${picked.length === 1 ? "model" : "models"}.` };
    }
    if (!id) return { status: "failed", message: "Save the community first." };
    if (k === "project") {
      const r = await runCreateProject(id, hub || prefill?.hub || "", template || null);
      if (!r.ok) return fail(r);
      const s = r.summary ?? {};
      projectRef.current = String(s.project ?? projectRef.current ?? "");
      setProject(projectRef.current);
      if (s.reused) return { status: "done", message: "The project already exists; reusing it." };
      const how = s.fromTemplate ? `from ${currentHub?.templates.find((t) => t.id === template)?.name ?? "the template"}` : "as a blank project";
      const admin = s.admin === "added" ? "you're its project admin" : s.admin === "already a member" ? "you're already a member" : `adding you as admin ${s.admin}`;
      return { status: "done", message: `${s.name} created ${how}; ${admin}.${s.templateNote ? ` ${s.templateNote}` : ""}` };
    }
    if (k === "ready") {
      for (let n = 0; n < 48; n++) {
        const r = await runProjectReady(id);
        if (!r.ok) return fail(r);
        if (r.summary?.ready) return { status: "done", message: "Docs is open." };
        mark("ready", { status: "running", message: `Forma is still setting up the project (status ${r.summary?.status ?? "pending"}). Checking every 5 seconds.` });
        await sleep(5000);
      }
      return { status: "failed", message: "Forma hasn't finished setting up the project after 4 minutes. Try again in a minute." };
    }
    if (k === "folders") {
      const r = await runFolders(id);
      if (!r.ok) return fail(r);
      const s = r.summary as { created: number; exists: number; failed: number; attributes?: { wanted: number; failed: unknown[] }[] };
      const attrs = (s.attributes ?? []).reduce((n, a) => n + a.wanted, 0);
      const bad = s.failed + (s.attributes ?? []).reduce((n, a) => n + a.failed.length, 0);
      return {
        status: bad ? "failed" : "done",
        message: `${s.created} folders created${s.exists ? `, ${s.exists} already there` : ""}; ${attrs} custom attributes on 03 - Plan Models and 04 - Lots.${bad ? ` ${bad} failed; try again.` : ""}`,
      };
    }
    if (k === "models") {
      let copied = 0;
      for (let n = 0; n < 6; n++) {
        const r = await runModels(id);
        if (!r.ok) return fail(r);
        const s = r.summary as { done: boolean; models: number; uploaded: number; alreadyThere: number; failed: number; rows: { path: string; note?: string; state: string }[] };
        copied += s.uploaded;
        if (s.done) {
          const before = s.uploaded + s.alreadyThere - copied;
          return { status: "done", message: `${s.models} models in 03 - Plan Models: ${copied} files copied with their attributes${before > 0 ? `, ${before} already there` : ""}.` };
        }
        const failedRow = s.rows.find((x) => x.state === "failed");
        if (failedRow && !s.uploaded) return { status: "failed", message: `${failedRow.path}: ${failedRow.note ?? "failed"}` };
        mark("models", { status: "running", message: `${copied} files copied so far; continuing.` });
      }
      return { status: "failed", message: "Some files didn't copy after several tries. Try again." };
    }
    if (k === "picture") {
      if (pictureRef.current) return { status: "skipped", message: "Kept the picture it already has." };
      const r = await runPicture(id);
      if (!r.ok) return { status: "skipped", message: `No picture this time (${r.message}). Make one later from the community page.` };
      pictureRef.current = String(r.summary?.url ?? "");
      return { status: "done", message: "Made up from the models' approved renderings." };
    }
    const r = await runFinish(id);
    if (!r.ok) return fail(r);
    return { status: "done", message: "Listed under In Forma." };
  }

  async function runFrom(start: number) {
    setRunning(true);
    setFailedAt(null);
    for (let i = start; i < STAGES.length; i++) {
      const k = STAGES[i].key;
      mark(k, { status: "running" });
      let s: StageState;
      try {
        s = await stage(k);
      } catch (e) {
        s = { status: "failed", message: (e as Error).message || "Something went wrong." };
      }
      mark(k, s);
      if (s.status === "failed") {
        setFailedAt(i);
        setRunning(false);
        return;
      }
    }
    setRunning(false);
    setResult({ slug: slugRef.current ?? "", project: projectRef.current, picture: pictureRef.current });
    try { localStorage.removeItem(DRAFT); } catch { /* ignore */ }
  }

  const begin = () => {
    setStep(3);
    runFrom(0);
  };

  // ---------------------------------------------------------------- layout
  const summaries = [
    form.name ? `${form.name}${form.city ? `, ${form.city}` : ""}${form.state ? ` ${form.state}` : ""}` : "",
    picked.length ? `${picked.length} ${picked.length === 1 ? "model" : "models"}` : "",
    project ? "Project created" : currentHub ? currentHub.name : "",
    result ? "Done" : running ? "Running" : failedAt !== null ? "Stopped" : "",
  ];

  return (
    <div className="mt-10 grid gap-10 lg:grid-cols-[14rem_1fr]">
      <ol className="flex gap-2 overflow-x-auto border-b border-ink pb-3 lg:flex-col lg:gap-0 lg:border-b-0 lg:border-r lg:pb-0 lg:pr-6">
        {STEPS.map((s, i) => {
          const can = !started && i < 3 && (i <= step || problems.slice(0, i).every((p) => !p.length));
          return (
            <li key={s} className="shrink-0">
              <button type="button" disabled={!can} onClick={() => setStep(i)} aria-current={step === i ? "step" : undefined}
                className={`flex w-full items-baseline gap-3 py-2 pr-3 text-left ${step === i ? "text-ink" : "text-graphite"} ${can ? "hover:text-ink" : ""}`}>
                <span className={`condensed grid h-7 w-7 shrink-0 place-items-center border text-sm font-semibold ${step === i ? "border-ink bg-ink text-paper" : "border-poche"}`}>{i + 1}</span>
                <span>
                  <span className={`block ${step === i ? "font-semibold" : ""}`}>{s}</span>
                  {summaries[i] && <span className="hidden text-sm text-graphite lg:block">{summaries[i]}</span>}
                </span>
              </button>
            </li>
          );
        })}
      </ol>

      <div className="min-w-0">
        {step === 0 && (
          <Panel title="Where is the community?" problems={problems[0]} next={() => setStep(1)} nextLabel="Next: pick the models">
            <div className="grid gap-5 sm:grid-cols-6">
              <label className={`${label} sm:col-span-4`}>Community name
                <input className={field} value={form.name} onChange={(e) => set("name")(e.target.value)} placeholder="Cypress Bend" />
              </label>
              <label className={`${label} sm:col-span-2`}>Code, used in file names
                <input className={`${field} uppercase`} value={form.code} maxLength={6}
                  onChange={(e) => { setCodeTouched(true); set("code")(e.target.value.toUpperCase()); }} placeholder="CBEN" />
              </label>
              <label className={`${label} sm:col-span-4`}>Division
                <select className={field} value={form.division} onChange={(e) => set("division")(e.target.value)}>
                  <option value="">Pick a division</option>
                  {divisions.map((d) => <option key={d.code} value={d.code}>{d.name}</option>)}
                </select>
              </label>
              <label className={`${label} sm:col-span-2`}>Homesites planned
                <input className={field} inputMode="numeric" value={form.lots_planned} onChange={(e) => set("lots_planned")(e.target.value.trim())} placeholder="120" />
              </label>
              <label className={`${label} sm:col-span-6`}>Street address of the entrance or sales center
                <input className={field} value={form.address_line} onChange={(e) => set("address_line")(e.target.value)} placeholder="12400 Spring Cypress Road" />
              </label>
              <label className={`${label} sm:col-span-3`}>City
                <input className={field} value={form.city} onChange={(e) => set("city")(e.target.value)} placeholder="Tomball" />
              </label>
              <label className={`${label} sm:col-span-2`}>State
                <select className={field} value={form.state} onChange={(e) => set("state")(e.target.value)}>
                  <option value="">State</option>
                  {states.map((s) => <option key={s.code} value={s.code}>{s.name}</option>)}
                </select>
              </label>
              <label className={`${label} sm:col-span-1`}>ZIP
                <input className={field} inputMode="numeric" value={form.postal_code} onChange={(e) => set("postal_code")(e.target.value.trim())} placeholder="77375" />
              </label>
              <label className={`${label} sm:col-span-3`}>Latitude (optional)
                <input className={field} inputMode="decimal" value={form.latitude} onChange={(e) => set("latitude")(e.target.value.trim())} placeholder="30.0972" />
              </label>
              <label className={`${label} sm:col-span-3`}>Longitude (optional)
                <input className={field} inputMode="decimal" value={form.longitude} onChange={(e) => set("longitude")(e.target.value.trim())} placeholder="-95.6161" />
              </label>
            </div>
            <p className="mt-4 text-sm text-graphite">The address and coordinates go on the Forma project, so it shows up in the right place on the project map.</p>
          </Panel>
        )}

        {step === 1 && (
          <Panel title="Which models does it build?" problems={problems[1]} back={() => setStep(0)} next={() => setStep(2)} nextLabel="Next: the Forma project">
            <ModelPicker plans={plans} division={division} chosen={form.models}
              onChange={(models) => setForm((f) => ({ ...f, models }))} />
          </Panel>
        )}

        {step === 2 && (
          <Panel title="The Forma project" problems={problems[2]} back={() => setStep(1)} next={begin}
            nextLabel={project ? "Continue onboarding" : "Create the project and onboard"}>
            {!user ? (
              <div className="flex flex-wrap items-center gap-4 border-b border-ink pb-6">
                <p>Onboarding creates the project with your Autodesk account.</p>
                <a href={`/api/auth/login?next=${encodeURIComponent(`/communities/new${prefill ? `?from=${prefill.slug}` : ""}`)}`}
                  className="inline-flex h-11 items-center bg-ink px-6 font-medium text-paper hover:bg-graphite">Sign in with Autodesk</a>
              </div>
            ) : project ? (
              <p className="border-b border-ink pb-6">
                The project is already created.{" "}
                <a href={prefill?.forma_url ?? formaLink(project)} target="_blank" rel="noreferrer" className={linkCls}>Open it in Forma</a>.
                Continuing picks up where onboarding stopped; nothing is created twice.
              </p>
            ) : (
              <div className="grid gap-5 sm:grid-cols-2">
                {!hubs && !hubError && <p className="text-graphite sm:col-span-2">Finding your hubs and project templates.</p>}
                {hubError && <p role="alert" className="border-l-4 border-ink bg-trace px-4 py-3 sm:col-span-2">Forma didn&apos;t answer: {hubError}</p>}
                {hubs && (
                  <>
                    <label className={label}>Hub
                      <select className={field} value={hub} onChange={(e) => {
                        setHub(e.target.value);
                        setTemplate(hubs.find((h) => h.id === e.target.value)?.templates.find((t) => /community template/i.test(t.name))?.id ?? "");
                      }}>
                        {hubs.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
                      </select>
                    </label>
                    <label className={label}>Start from
                      <select className={field} value={template} onChange={(e) => setTemplate(e.target.value)}>
                        <option value="">A blank project (Plat adds the folders)</option>
                        {currentHub?.templates.map((t) => <option key={t.id} value={t.id}>Template: {t.name}</option>)}
                      </select>
                    </label>
                    <label className={`${label} sm:col-span-2`}>Project name
                      <input className={field} value={form.project_name} onChange={(e) => set("project_name")(e.target.value)} placeholder={projectName} />
                    </label>
                  </>
                )}
              </div>
            )}
            <div className="mt-8">
                <h3 className="condensed text-xl font-semibold">What happens next</h3>
                <ul className="mt-2 flex flex-col gap-1.5">
                  <li>{project ? "Reuses the project" : <>Creates <span className="font-semibold">{projectName}</span>{currentHub ? ` in ${currentHub.name}` : ""}</>}
                    {form.city && <> at {[form.address_line, form.city, form.state, form.postal_code].filter(Boolean).join(", ")}</>}, with you as project admin.</li>
                  <li>Adds the community folders (03 - Plan Models, 04 - Lots and the rest) and their custom attributes.</li>
                  <li>Copies {picked.map((p) => p.name).join(", ") || "the models"} from Plat - Plan Library into 03 - Plan Models, drawing and sheets, tagged with the source version.</li>
                  <li>Paints a made-up picture of the community from the models&apos; approved renderings.</li>
                </ul>
                {!project && <p className="mt-3 text-sm text-graphite">Forma projects can be archived later but not deleted.</p>}
            </div>
          </Panel>
        )}

        {step === 3 && (
          <section aria-labelledby="run">
            <h2 id="run" className="condensed border-b border-ink pb-2 text-3xl font-semibold tracking-tight">
              {result ? `${form.name} is in Forma` : `Onboarding ${form.name}`}
            </h2>
            <ol className="mt-4" aria-live="polite">
              {STAGES.map((s) => <StageRow key={s.key} label={s.label} state={stages[s.key]} />)}
            </ol>
            {failedAt !== null && !running && (
              <div className="mt-6 flex flex-wrap items-center gap-4">
                <button type="button" className={button} onClick={() => runFrom(failedAt)}>Try again from here</button>
                <p className="text-sm text-graphite">Every step checks what&apos;s already there, so trying again doesn&apos;t duplicate anything.</p>
              </div>
            )}
            {result && (
              <div className="mt-8 grid gap-6 md:grid-cols-[3fr_2fr]">
                {result.picture ? (
                  <figure>
                    <div className="relative aspect-video border border-ink">
                      <Image src={result.picture} alt={`Illustration of ${form.name}`} fill sizes="(min-width: 768px) 60vw, 100vw" className="object-cover" />
                    </div>
                    <figcaption className="mt-1 text-sm text-graphite">Illustration, made up from the models&apos; renderings.</figcaption>
                  </figure>
                ) : <div />}
                <div className="flex flex-col items-start gap-3">
                  <Link href={`/communities/${result.slug}`} className={button + " inline-flex items-center"}>Open the community</Link>
                  {result.project && <a href={formaLink(result.project)} target="_blank" rel="noreferrer" className={linkCls}>Open the project in Forma</a>}
                  <Link href="/communities" className={linkCls}>Back to Communities</Link>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function Panel({ title, problems, back, next, nextLabel, children }: {
  title: string; problems: string[]; back?: () => void; next: () => void; nextLabel: string; children: React.ReactNode;
}) {
  const [tried, setTried] = useState(false);
  return (
    <section aria-labelledby="panel">
      <h2 id="panel" className="condensed border-b border-ink pb-2 text-3xl font-semibold tracking-tight">{title}</h2>
      <div className="mt-6">{children}</div>
      {tried && problems.length > 0 && (
        <ul role="alert" className="mt-6 border-l-4 border-ink bg-trace px-4 py-3">
          {problems.map((p) => <li key={p}>{p}</li>)}
        </ul>
      )}
      <div className="mt-8 flex flex-wrap gap-3 border-t border-poche pt-6">
        {back && <button type="button" className={quiet} onClick={back}>Back</button>}
        <button type="button" className={button} onClick={() => (problems.length ? setTried(true) : next())}>{nextLabel}</button>
      </div>
    </section>
  );
}

function StageRow({ label: text, state }: { label: string; state: StageState }) {
  const mark = {
    waiting: <span className="h-4 w-4 border border-poche" />,
    running: <span className="h-4 w-4 border border-ink bg-npblue motion-safe:animate-pulse" />,
    done: <span className="grid h-4 w-4 place-items-center bg-ink text-[10px] leading-none text-paper">✓</span>,
    failed: <span className="grid h-4 w-4 place-items-center border-2 border-ink text-[11px] font-bold leading-none">!</span>,
    skipped: <span className="h-4 w-4 border border-poche bg-trace" />,
  }[state.status];
  const word = { waiting: "Waiting", running: "Running", done: "Done", failed: "Stopped", skipped: "Skipped" }[state.status];
  return (
    <li className="flex gap-4 border-b border-poche/60 py-3">
      <span className="mt-1 flex shrink-0" aria-hidden>{mark}</span>
      <span className="min-w-0">
        <span className={state.status === "waiting" ? "text-graphite" : "font-medium"}>{text}</span>
        <span className="sr-only">: {word}</span>
        {state.message && <span className={`block text-sm ${state.status === "failed" ? "text-ink" : "text-graphite"}`}>{state.message}</span>}
      </span>
    </li>
  );
}

function ModelPicker({ plans, division, chosen, onChange }: {
  plans: PlanChoice[]; division?: Division; chosen: string[]; onChange: (models: string[]) => void;
}) {
  const [scope, setScope] = useState<"division" | "all">(division ? "division" : "all");
  const [q, setQ] = useState("");
  const shown = plans.filter((p) => (scope === "all" || !division || p.division === division.code || chosen.includes(p.code))
    && (!q || `${p.name} ${p.code} ${p.collection ?? ""}`.toLowerCase().includes(q.toLowerCase())));
  const own = division ? plans.filter((p) => p.division === division.code).length : 0;
  const toggle = (code: string) => onChange(chosen.includes(code) ? chosen.filter((c) => c !== code) : [...chosen, code]);
  return (
    <>
      <div className="flex flex-wrap items-center gap-3">
        {division && (
          <div className="flex" role="group" aria-label="Plans to show">
            <button type="button" aria-pressed={scope === "division"} onClick={() => setScope("division")}
              className={`h-9 border px-3 text-sm ${scope === "division" ? "border-ink bg-ink text-paper" : "border-poche hover:border-ink"}`}>
              {division.name} {own}
            </button>
            <button type="button" aria-pressed={scope === "all"} onClick={() => setScope("all")}
              className={`h-9 border border-l-0 px-3 text-sm ${scope === "all" ? "border-ink bg-ink text-paper" : "border-poche hover:border-ink"}`}>
              All divisions {plans.length}
            </button>
          </div>
        )}
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a plan" aria-label="Find a plan"
          className="h-9 w-48 border border-poche bg-paper px-3 text-sm focus:border-ink" />
        <p className="ml-auto text-sm"><span className="font-semibold">{chosen.length}</span> picked</p>
      </div>
      {division && own === 0 && scope === "division" && (
        <p className="mt-4 text-graphite">The {division.name} division has no plans in the library yet; showing the ones already picked.</p>
      )}
      <ul className="mt-5 grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
        {shown.map((p) => {
          const on = chosen.includes(p.code);
          return (
            <li key={p.code}>
              <label className={`block h-full cursor-pointer border p-2 has-[:focus-visible]:ring-4 has-[:focus-visible]:ring-npblue ${on ? "border-ink outline outline-2 -outline-offset-2 outline-ink" : "border-poche hover:border-ink"} ${!p.inForma ? "cursor-not-allowed opacity-60" : ""}`}>
                <div className="relative aspect-[3/2] overflow-hidden bg-trace">
                  {p.image ? (
                    <Image src={p.image} alt="" fill sizes="(min-width: 1280px) 25vw, (min-width: 640px) 40vw, 90vw" className="object-cover" />
                  ) : p.elevation ? (
                    // eslint-disable-next-line @next/next/no-img-element -- static drawing exports of unknown size
                    <img src={p.elevation} alt="" className="h-full w-full bg-paper object-contain p-2" />
                  ) : null}
                  <span className={`absolute left-2 top-2 grid h-6 w-6 place-items-center border border-ink ${on ? "bg-ink text-paper" : "bg-paper/90"}`} aria-hidden>
                    {on ? "✓" : ""}
                  </span>
                </div>
                <div className="mt-2 flex items-baseline gap-2">
                  <input type="checkbox" className="sr-only" checked={on} disabled={!p.inForma} onChange={() => toggle(p.code)} />
                  <span className="condensed text-xl font-semibold">{p.name}</span>
                  <span className="text-sm text-graphite">{p.code}</span>
                </div>
                <p className="text-sm text-graphite">
                  {p.beds} beds, {p.baths} baths, {p.sf.toLocaleString("en-US")} sf, {p.stories === 1 ? "1 story" : `${p.stories} stories`}{p.lot ? `, ${p.lot}' lot` : ""}
                </p>
                {(!p.inForma || p.review) && (
                  <p className="mt-1 flex flex-wrap gap-2 text-xs">
                    {!p.inForma && <span className="bg-trace px-1.5 py-0.5">Not in the plan library project yet</span>}
                    {p.review && <span className="bg-npblue px-1.5 py-0.5">Needs review</span>}
                  </p>
                )}
              </label>
            </li>
          );
        })}
      </ul>
      {!shown.length && <p className="mt-6 text-graphite">No plans match. Clear the search or show all divisions.</p>}
    </>
  );
}
