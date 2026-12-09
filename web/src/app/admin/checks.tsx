"use client";

import { useEffect, useState, useTransition } from "react";
import definitions from "@/data/acc_attribute_definitions.json";
import structure from "@/data/acc_folder_structure.json";
import library from "@/data/acc_library_structure.json";
import type { CheckResult } from "@/lib/aps/checks";
import type { LibraryRow } from "@/lib/aps/library";
import type { FileRow } from "@/lib/aps/populate";
import type { TreeRow } from "@/lib/aps/provision";
import {
  checkFormaNow, cloudAutocad, convertToDwg, fillSample, listFolders, provisionFolders, publishPlanLibrary, runS1, runS2, runS3,
  turnOnUpdates,
} from "./actions";

type Project = { hub: string; hubName: string; id: string; name: string };
type Folder = { id: string; name: string };
const STORE = "plat-acc-checks";
const definitionCount = definitions.definitions.length;

function load(): { project?: Project; folder?: string } {
  try { return JSON.parse(localStorage.getItem(STORE) ?? "{}"); } catch { return {}; }
}
function save(v: { project?: Project; folder?: string }) {
  try { localStorage.setItem(STORE, JSON.stringify(v)); } catch { /* storage blocked: selections just won't persist */ }
}

const button = "h-11 shrink-0 bg-ink px-5 font-medium text-paper hover:bg-graphite disabled:bg-poche disabled:text-graphite";
const small = "h-9 shrink-0 border border-ink px-3 text-sm hover:bg-trace";
const field = "h-11 border border-ink bg-paper px-3";

type Sample = { community: string; project: string; folders: number; files: number; megabytes: number };

export function Checks({ sample }: { sample: Sample }) {
  const [pending, start] = useTransition();
  const [running, setRunning] = useState("");
  const [match, setMatch] = useState("Plat");
  const [r1, setR1] = useState<CheckResult>();
  const [project, setProject] = useState<Project>();
  const [rf, setRf] = useState<CheckResult>();
  const [folder, setFolder] = useState("");
  const [r2, setR2] = useState<CheckResult>();
  const [r3, setR3] = useState<CheckResult>();
  const [r5, setR5] = useState<CheckResult>();
  const [r6, setR6] = useState<CheckResult>();
  const [r7, setR7] = useState<CheckResult>();
  const [r8, setR8] = useState<CheckResult>();
  const [r9, setR9] = useState<CheckResult>();
  const [onePlan, setOnePlan] = useState("");

  useEffect(() => {
    // Restore the last selection after mount (browser storage doesn't exist during server rendering).
    const v = load();
    /* eslint-disable react-hooks/set-state-in-effect */
    if (v.project) setProject(v.project);
    if (v.folder) setFolder(v.folder);
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);
  useEffect(() => save({ project, folder }), [project, folder]);

  const go = (name: string, fn: () => Promise<void>) => {
    setRunning(name);
    start(async () => { await fn(); setRunning(""); });
  };
  const projects = (r1?.summary.projects as Project[] | undefined) ?? [];
  const folderList = (rf?.summary.folders as Folder[] | undefined) ?? [];
  const ready = Boolean(project && folder.startsWith("urn:"));

  return (
    <div className="mt-10 flex flex-col gap-14">
      <Step n={1} title="Find the template project" check="S1">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(e) => { e.preventDefault(); go("s1", async () => setR1(await runS1(match))); }}>
          <label className="flex min-w-64 flex-1 flex-col gap-1 text-sm text-graphite">
            Project name contains (leave empty to list every Forma project)
            <input value={match} onChange={(e) => setMatch(e.target.value)} className={`${field} text-ink`} />
          </label>
          <button className={button} disabled={pending}>{running === "s1" ? "Listing projects" : "List projects"}</button>
        </form>
        {r1 && <Outcome r={r1} />}
        {projects.length > 0 && (
          <ul className="mt-4 max-h-96 overflow-y-auto border-t border-ink">
            {projects.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-4 border-b border-poche/60 py-2">
                <span>{p.name} <span className="text-sm text-graphite">{p.hubName}</span></span>
                <button type="button" className={small} onClick={() => { setProject(p); setFolder(""); setRf(undefined); }}>
                  {project?.id === p.id ? "Selected" : "Use this project"}
                </button>
              </li>
            ))}
          </ul>
        )}
      </Step>

      <Step n={2} title="Pick a throwaway test folder" check="">
        {project ? (
          <>
            <p>Template project: <span className="font-semibold">{project.name}</span></p>
            <p className="text-sm text-graphite">
              Create an empty folder under Project Files in Forma first (for example _plat-spike), then list the folders.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button" className={button} disabled={pending}
                onClick={() => go("folders", async () => setRf(await listFolders(project.hub, project.id)))}>
                {running === "folders" ? "Listing folders" : "List folders"}
              </button>
            </div>
            {rf && <Outcome r={rf} />}
            {folderList.length > 0 && (
              <ul className="mt-4 border-t border-ink">
                {folderList.map((f) => (
                  <li key={f.id} className="flex items-center justify-between gap-4 border-b border-poche/60 py-2">
                    <span>{f.name}</span>
                    <button type="button" className={small} onClick={() => setFolder(f.id)}>
                      {folder === f.id ? "Selected" : "Use this folder"}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <label className="mt-4 flex flex-col gap-1 text-sm text-graphite">
              Or paste a folder URN (from the folderUrn part of the Forma address bar)
              <input value={folder} onChange={(e) => setFolder(e.target.value.trim())} className={`${field} text-ink`}
                placeholder="urn:adsk.wipprod:fs.folder:co.…" />
            </label>
          </>
        ) : <p className="text-graphite">Pick a project in step 1.</p>}
      </Step>

      <Step n={3} title={`Create the ${definitionCount} custom attributes`} check="S2">
        <p className="text-graphite">Creates the attribute definitions on the test folder, then tries a duplicate name and a dropdown edit.</p>
        <button type="button" className={`${button} mt-3`} disabled={pending || !ready}
          onClick={() => go("s2", async () => setR2(await runS2(project!.id, folder)))}>
          {running === "s2" ? "Creating attributes" : "Create attributes"}
        </button>
        {r2 && <Outcome r={r2} />}
      </Step>

      <Step n={4} title="Upload the Beckman DXF and tag it" check="S3">
        <p className="text-graphite">
          Uploads the drawing, writes its attributes right away, reads them back, then uploads a second version.
          For the required-attribute test, mark an attribute required on another folder in Forma, select that folder in
          step 2 and run this again.
        </p>
        <button type="button" className={`${button} mt-3`} disabled={pending || !ready}
          onClick={() => go("s3", async () => setR3(await runS3(project!.id, folder)))}>
          {running === "s3" ? "Uploading and tagging" : "Upload and tag"}
        </button>
        {r3 && <Outcome r={r3} />}
      </Step>

      <Step n={5} title="Set up the community folders" check="">
        {project ? (
          <>
            <p>
              Creates this folder structure under Project Files in <span className="font-semibold">{project.name}</span>,
              plus the custom attributes on 03 - Plan Models and 04 - Lots. Only missing folders are created; nothing
              is renamed or deleted, so it&apos;s safe to run again.
            </p>
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button" className={small} disabled={pending}
                onClick={() => go("plan", async () => setR5(await provisionFolders(project.hub, project.id, true)))}>
                {running === "plan" ? "Checking the project" : "Check what's there"}
              </button>
              <button type="button" className={button} disabled={pending}
                onClick={() => go("create", async () => setR5(await provisionFolders(project.hub, project.id, false)))}>
                {running === "create" ? "Creating folders" : "Create missing folders"}
              </button>
            </div>
            {r5 && <Outcome r={r5} />}
            <FolderTree rows={r5?.summary.tree as TreeRow[] | undefined} dryRun={Boolean(r5?.summary.dryRun)} />
          </>
        ) : <p className="text-graphite">Pick a project in step 1.</p>}
      </Step>

      <Step n={6} title={`Fill the ${sample.community} sample`} check="">
        {project ? (
          <>
            <p>
              Adds the sample community&apos;s plan models and sold lots to <span className="font-semibold">{project.name}</span>:
              {" "}{sample.folders} folders under 03 - Plan Models and 04 - Lots, and {sample.files} files
              ({sample.megabytes} MB) with their custom attributes. Files already in their folder aren&apos;t uploaded
              again, only their attributes are checked, so it&apos;s safe to run again.
            </p>
            {project.id !== sample.project && (
              <p className="mt-2 border-l-4 border-ink bg-trace px-4 py-3">
                This sample belongs to another project ({sample.project}). Pick the {sample.community} project in step 1.
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button" className={small} disabled={pending || project.id !== sample.project}
                onClick={() => go("sample-plan", async () => setR6(await fillSample(project.hub, project.id, true)))}>
                {running === "sample-plan" ? "Checking the project" : "Check what's there"}
              </button>
              <button type="button" className={button} disabled={pending || project.id !== sample.project}
                onClick={() => go("sample-fill", async () => setR6(await fillSample(project.hub, project.id, false)))}>
                {running === "sample-fill" ? "Uploading, about a minute" : "Fill the sample"}
              </button>
            </div>
            {r6 && <Outcome r={r6} />}
            <FileList rows={r6?.summary.rows as FileRow[] | undefined} />
          </>
        ) : <p className="text-graphite">Pick a project in step 1.</p>}
      </Step>

      <Step n={7} title="Publish the plan library to Forma" check="">
        {project ? (
          <>
            <p>
              Puts every plan in the library into <span className="font-semibold">{project.name}</span>: a folder per
              division and plan under {library.folders.map((f) => f.name).filter((n) => /Templates|Legacy/.test(n)).join(" and ")},
              with the template drawing, sheets and plot style, a Renderings folder with the approved renderings, and the
              custom attributes on every file. Library standards go in {library.folders[0].name}. A file that changed
              since the last run gets a new version; nothing is renamed or deleted, so it&apos;s safe to run again.
              Large runs stop after about four minutes: run again to finish.
            </p>
            {!project.name.toLowerCase().includes("plan library") && (
              <p className="mt-2 border-l-4 border-ink bg-trace px-4 py-3">
                This only runs on the plan library project (its name contains &quot;Plan Library&quot;). Pick it in step 1.
              </p>
            )}
            <div className="mt-3 flex flex-wrap gap-3">
              <button type="button" className={small} disabled={pending}
                onClick={() => go("library-plan", async () => setR7(await publishPlanLibrary(project.hub, project.id, true)))}>
                {running === "library-plan" ? "Checking the project" : "Check what's there"}
              </button>
              <button type="button" className={button} disabled={pending || !project.name.toLowerCase().includes("plan library")}
                onClick={() => go("library-publish", async () => setR7(await publishPlanLibrary(project.hub, project.id, false)))}>
                {running === "library-publish" ? "Publishing, up to four minutes" : "Publish the library"}
              </button>
            </div>
            {r7 && <Outcome r={r7} />}
            <FileList rows={r7?.summary.rows as LibraryRow[] | undefined} />
          </>
        ) : <p className="text-graphite">Pick a project in step 1.</p>}
      </Step>

      <Step n={8} title="Make the drawings real DWGs" check="Automation API">
        <p>
          Cloud AutoCAD (the Automation API, on Plat&apos;s APS app) opens every plan drawing Plat keeps in Forma as a DXF and
          saves it as a DWG: a new version of the same file, renamed .dwg, so links, history and custom attributes carry on.
          Library templates, community models and lot plans; models and lots that were current stay current. From then on
          Forma holds the drawing: publishing never writes over it, and new versions saved in AutoCAD come back through
          step 9. Each drawing takes AutoCAD about half a minute; a run stops after about four minutes, so run it again
          until nothing is left.
        </p>
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" className={small} disabled={pending}
            onClick={() => go("acad", async () => setR8(await cloudAutocad()))}>
            {running === "acad" ? "Asking the Automation API" : "Check cloud AutoCAD"}
          </button>
          <label className="flex items-center gap-2 text-sm">
            Only plan
            <input className="h-9 w-24 border border-ink bg-paper px-2" value={onePlan} placeholder="all"
              onChange={(e) => setOnePlan(e.target.value)} aria-label="Plan code to convert (empty for all)" />
          </label>
          <button type="button" className={small} disabled={pending}
            onClick={() => go("dwg-plan", async () => setR8(await convertToDwg(true, onePlan)))}>
            {running === "dwg-plan" ? "Counting" : "What's still DXF"}
          </button>
          <button type="button" className={button} disabled={pending}
            onClick={() => go("dwg-run", async () => setR8(await convertToDwg(false, onePlan)))}>
            {running === "dwg-run" ? "Converting, up to four minutes" : onePlan.trim() ? `Convert plan ${onePlan.trim()} to DWG` : "Convert to DWG"}
          </button>
        </div>
        {r8 && <Outcome r={r8} />}
        <FileList rows={r8?.summary.rows as LibraryRow[] | undefined} />
      </Step>

      <Step n={9} title="Take changes from Forma" check="Webhooks">
        <p>
          When someone saves a new version of a plan drawing in Forma (from AutoCAD or an upload), Forma calls Plat, which
          reads the drawing (a DWG through cloud AutoCAD), updates the plan&apos;s area, rooms and program, posts it to the
          feed and flags the community models and lot plans made from the earlier version. When an issue is created,
          edited or closed in a community&apos;s Forma project, Plat reads that community&apos;s issues and RFIs again, so
          Home and the community page follow. Turning it on signs Plat up for both in the plan library and every community
          project, with the Autodesk sign-in Plat keeps (encrypted) from your last sign-in. Checking now looks for versions
          Plat hasn&apos;t seen, the same way, without waiting.
        </p>
        <div className="mt-3 flex flex-wrap gap-3">
          <button type="button" className={button} disabled={pending}
            onClick={() => go("hooks", async () => setR9(await turnOnUpdates()))}>
            {running === "hooks" ? "Signing up" : "Turn on automatic updates"}
          </button>
          <button type="button" className={small} disabled={pending}
            onClick={() => go("check-forma", async () => setR9(await checkFormaNow()))}>
            {running === "check-forma" ? "Checking Forma, up to four minutes" : "Check Forma for new versions now"}
          </button>
        </div>
        {r9 && <Outcome r={r9} />}
      </Step>
    </div>
  );
}

/** Each file and what happened to it on the last run. */
function FileList({ rows }: { rows?: (FileRow | LibraryRow)[] }) {
  if (!rows?.length) return null;
  const label: Record<LibraryRow["state"], string> = {
    uploaded: "Uploaded", versioned: "New version", exists: "Already there", fixed: "Attributes fixed", pending: "Not uploaded",
    failed: "Failed",
  };
  return (
    <ul className="mt-6 border-t border-ink" aria-label="Files">
      {rows.map((r) => (
        <li key={r.path} className="grid grid-cols-[1fr_auto] gap-4 border-b border-poche/60 py-2 text-sm">
          <span className="break-all">{r.path}{r.note && <span className="block text-graphite">{r.note}</span>}</span>
          <span className={r.state === "failed" ? "font-semibold" : "text-graphite"}>{label[r.state]}</span>
        </li>
      ))}
    </ul>
  );
}

type Node = { name: string; purpose?: string; role?: string; children?: Node[] };

/** The planned tree; after a run, each folder shows whether it was already there or got created. */
function FolderTree({ rows, dryRun }: { rows?: TreeRow[]; dryRun: boolean }) {
  const state = new Map((rows ?? []).map((r) => [r.path, r.state]));
  const label: Record<TreeRow["state"], string> = {
    exists: "Already there", created: "Created", missing: dryRun ? "Will be created" : "Missing", failed: "Failed",
  };
  const flat: { path: string; name: string; depth: number; node: Node }[] = [];
  const walk = (nodes: Node[], prefix: string, depth: number) => nodes.forEach((n) => {
    const path = prefix ? `${prefix} / ${n.name}` : n.name;
    flat.push({ path, name: n.name, depth, node: n });
    if (n.children) walk(n.children, path, depth + 1);
  });
  walk(structure.folders as Node[], "", 0);
  return (
    <ul className="mt-6 border-t border-ink" aria-label="Folder structure">
      <li className="border-b border-poche/60 py-2 font-semibold">{structure.root}</li>
      {flat.map(({ path, name, depth, node }) => {
        const s = state.get(path);
        return (
          <li key={path} className="grid grid-cols-[1fr_auto] gap-4 border-b border-poche/60 py-2"
            style={{ paddingLeft: `${(depth + 1) * 1.25}rem` }}>
            <span>
              <span className={depth === 0 ? "font-semibold" : ""}>{name}</span>
              {node.role && <span className="ml-2 bg-npblue px-1.5 py-0.5 text-sm">Managed by Plat</span>}
              {depth === 0 && node.purpose && <span className="block text-sm text-graphite">{node.purpose}</span>}
            </span>
            <span className={`text-sm ${s === "failed" ? "font-semibold" : "text-graphite"}`}>{s ? label[s] : ""}</span>
          </li>
        );
      })}
    </ul>
  );
}

function Step({ n, title, check, children }: { n: number; title: string; check: string; children: React.ReactNode }) {
  return (
    <section aria-labelledby={`step-${n}`}>
      <h2 id={`step-${n}`} className="lettering flex items-baseline gap-3 border-b border-ink pb-2 text-2xl font-semibold">
        <span>{n}. {title}</span>
        {check && <span className="text-base font-normal text-graphite">{check}</span>}
      </h2>
      <div className="mt-4">{children}</div>
    </section>
  );
}

function Outcome({ r }: { r: CheckResult }) {
  const rest = Object.fromEntries(Object.entries(r.summary).filter(([k]) => !["projects", "folders", "ids", "tree", "rows"].includes(k) || (k === "folders" && !Array.isArray(r.summary.folders))));
  return (
    <div className="mt-4" aria-live="polite">
      <p className={r.ok ? "" : "font-semibold"}>{r.ok ? "Done." : `Didn't finish: ${r.error}`}</p>
      {Object.keys(rest).length > 0 && (
        <pre className="mt-2 max-h-96 overflow-auto bg-trace p-3 text-sm">{JSON.stringify(rest, null, 2)}</pre>
      )}
      {r.calls.length > 0 && (
        <details className="mt-2 text-sm">
          <summary className="cursor-pointer text-graphite">{r.calls.length} API calls</summary>
          <table className="mt-2 w-full">
            <tbody>
              {r.calls.map((c, i) => (
                <tr key={i} className="border-b border-poche/60 align-top">
                  <td className="py-1 pr-2">{c.status}</td>
                  <td className="py-1 pr-2">{c.method}</td>
                  <td className="break-all py-1 pr-2">{c.path}</td>
                  <td className="py-1 text-right text-graphite">{c.ms} ms</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}
