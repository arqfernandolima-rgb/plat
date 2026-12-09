import type { Metadata } from "next";
import Link from "next/link";
import attributes from "@/data/acc_attribute_definitions.json";
import communityTree from "@/data/acc_folder_structure.json";
import libraryTree from "@/data/acc_library_structure.json";
import { PlatMark } from "../brand";
import { Icon, type IconName } from "../icons";

export const metadata: Metadata = {
  title: "How it works",
  description: "What Plat calls in Autodesk Forma, what it creates there and why.",
};

// The APIs, folders and attributes below are the ones the code uses (lib/aps/*). The folder trees and the attribute
// matrix are read from the same JSON files provisioning and publishing use, so they stay in step.

type Api = { name: string; what: string; calls: string[]; outside?: boolean };
const APIS: Api[] = [
  {
    name: "Authentication",
    what: "Sign in with Autodesk. Plat works as you, with your permissions in Forma. Tokens stay on the server, encrypted; the browser never sees them.",
    calls: ["GET /authentication/v2/authorize", "POST /authentication/v2/token",
      "scopes: data:read data:write data:create account:read account:write user-profile:read"],
  },
  {
    name: "Data Management",
    what: "Hubs, projects, folders, files and versions: everything that lands in Docs. Uploads and downloads go straight to cloud storage through signed links.",
    calls: ["GET /project/v1/hubs/{hub}/projects/{project}/topFolders", "POST /data/v1/projects/{project}/folders",
      "GET /data/v1/projects/{project}/folders/{folder}/contents", "POST /data/v1/projects/{project}/storage",
      "POST /data/v1/projects/{project}/items", "POST /data/v1/projects/{project}/versions",
      "GET /oss/v2/buckets/{bucket}/objects/{object}/signeds3upload", "GET /oss/v2/buckets/{bucket}/objects/{object}/signeds3download"],
  },
  {
    name: "Docs custom attributes",
    what: "Defines Plat's attributes on its folders and fills them in on every file, so the plan data shows up as columns in Docs.",
    calls: ["POST /bim360/docs/v1/projects/{project}/folders/{folder}/custom-attribute-definitions",
      "POST /bim360/docs/v1/projects/{project}/versions:batch-get",
      "POST /bim360/docs/v1/projects/{project}/versions/{version}/custom-attributes:batch-update"],
  },
  {
    name: "Admin",
    what: "Creates a community's project from your template project, with its address and job number, and adds you as project admin.",
    calls: ["GET /construction/admin/v1/accounts/{account}/projects?filter[classification]=template",
      "POST /construction/admin/v1/accounts/{account}/projects", "GET /construction/admin/v1/projects/{project}",
      "POST /construction/admin/v1/projects/{project}/users"],
  },
  {
    name: "Automation API for AutoCAD",
    what: "AutoCAD in the cloud. Saves Plat's drawings as real DWGs, reads the DWGs people save, and runs scripted edits for demos. It runs on Plat's own app token.",
    calls: ["POST /da/us-east/v3/activities", "POST /da/us-east/v3/workitems", "GET /da/us-east/v3/workitems/{id}", "scope: code:all (the app's own token)"],
  },
  {
    name: "Webhooks",
    what: "Forma calls Plat when a file gets a new version or an issue changes, so nobody has to press refresh.",
    calls: ["POST /webhooks/v1/systems/data/events/dm.version.added/hooks",
      "POST /webhooks/v1/systems/autodesk.construction.issues/events/issue.updated-1.0/hooks (also created, deleted, restored)",
      "POST /webhooks/v1/tokens (the secret each call is signed with)"],
  },
  {
    name: "Locations",
    what: "A Phase > Block > Lot tree in Forma Build, one node per homesite, so field work lands on the right lot.",
    calls: ["POST /construction/locations/v2/projects/{project}/trees/default/nodes"],
  },
  {
    name: "Assets",
    what: "A Homes category, the Home stages status set, six home attributes and one asset per sold lot. Plat reads the stages back.",
    calls: ["POST /construction/assets/v1/projects/{project}/categories", "POST /construction/assets/v1/projects/{project}/status-step-sets",
      "POST /construction/assets/v1/projects/{project}/custom-attributes", "POST /construction/assets/v2/projects/{project}/assets:batch-create",
      "GET /construction/assets/v2/projects/{project}/assets"],
  },
  {
    name: "Issues",
    what: "Reads issues with their type, due date and location. An issue typed Plan template becomes a finding on the plan in the library.",
    calls: ["GET /construction/issues/v1/projects/{project}/issues", "GET /construction/issues/v1/projects/{project}/issue-types?include=subtypes"],
  },
  {
    name: "RFIs",
    what: "Reads RFIs and the lot each one is on.",
    calls: ["POST /construction/rfis/v3/projects/{project}/search:rfis"],
  },
  {
    name: "Classifications and Takeoff",
    what: "Publishes Plat's cost items as a classification, sets up a takeoff package per plan, and reads what an estimator measured.",
    calls: ["POST /construction/classifications/v1/projects/{project}/trees:import", "GET /construction/takeoff/v1/projects/{project}/packages",
      "POST /construction/takeoff/v1/projects/{project}/packages", "GET .../packages/{package}/takeoff-types",
      "GET .../packages/{package}/takeoff-items", "GET /construction/takeoff/v1/projects/{project}/content-views"],
  },
];
const OUTSIDE: Api[] = [
  { name: "Google Gemini", what: "Draws the facade renderings and the community pictures, then checks each rendering against its drawing. Every AI image is labeled as one.", calls: [], outside: true },
  { name: "Supabase", what: "Plat's database: plans, rooms, facades, costs, findings, lineage and the link to every file in Forma.", calls: [], outside: true },
  { name: "Vercel", what: "Hosts the web app and the small Python function that draws lot plans and plot plans.", calls: [], outside: true },
];

const STEPS: { icon: IconName; title: string; text: string; forma: string; apis: string[] }[] = [
  {
    icon: "library", title: "Publish the library",
    text: "Every template plan goes into one plan library project: a folder per division and per plan with the drawing, sheet set and plot style, the approved renderings and a takeoff workbook.",
    forma: "Folders, files, custom attributes, DWGs",
    apis: ["Data Management", "Docs custom attributes", "Automation API for AutoCAD"],
  },
  {
    icon: "review", title: "Clean it up and fill it in",
    text: "Plat scores each plan out of 100, finds copies across divisions, renders each facade and prices it. Review decisions change Plat's records, never the files in Forma.",
    forma: "Renderings, takeoff workbooks, cost items, takeoff packages",
    apis: ["Classifications and Takeoff", "Google Gemini"],
  },
  {
    icon: "community", title: "Onboard a community",
    text: "Plat makes the community's Forma project from your template, adds its folders and attributes, and copies in the models you pick, remembering which library version each came from.",
    forma: "A project, its folders and attributes, the model drawings",
    apis: ["Admin", "Data Management", "Docs custom attributes", "Webhooks"],
  },
  {
    icon: "lotSold", title: "Sell a lot",
    text: "Plat draws the lot plan and plot plan for the buyer's facade, swing and options, files them under Phase > Block > Lot, saves a real DWG, and adds the home to Forma Build.",
    forma: "Lot folders and files, a location, a home asset",
    apis: ["Data Management", "Automation API for AutoCAD", "Locations", "Assets"],
  },
  {
    icon: "field", title: "Hear from the field",
    text: "Issues and RFIs on a lot come back to Plat. An issue about the plan itself becomes a finding on the template, so the library learns from what happens on site.",
    forma: "Nothing new: Plat only reads",
    apis: ["Issues", "RFIs", "Webhooks"],
  },
  {
    icon: "sync", title: "Follow every change",
    text: "Save a drawing in AutoCAD or a price in the takeoff workbook, and Forma tells Plat. Plat reads the new version, updates the plan, writes the numbers back on the file and flags everything built from the old one. Nothing updates on its own: a person decides.",
    forma: "Attributes written back, workbooks repriced",
    apis: ["Webhooks", "Automation API for AutoCAD", "Docs custom attributes"],
  },
];

const KINDS = [["template", "Template"], ["community_model", "Community model"], ["lot_plan", "Lot plan"], ["rendering", "Rendering"]] as const;
const typeLabel = (d: { type: string; arrayValues?: string[] }) =>
  d.type === "array" ? (d.arrayValues!.length <= 6 ? `Dropdown: ${d.arrayValues!.join(", ")}` : `Dropdown, ${d.arrayValues!.length} values`)
    : d.type === "date" ? "Date" : "Text";

const FACTS: [string, string][] = [
  ["Attributes come after the upload.", "Forma can't set custom attributes while a file uploads, so Plat writes them right after the first version (it took 0.3 seconds in testing). Later versions keep them."],
  ["Attribute definitions can't be edited by API.", "Plat only adds what's missing, and uses dropdowns only for lists that don't change. Forma has text, date and dropdown attributes; there's no number type, so Heated SF is text."],
  ["Files can't be copied between projects.", "A model goes from the library to a community by download and upload, and keeps the library version it came from, so Plat knows when it falls behind."],
  ["Forma slows down bursts of new files.", "After about 130 new files in three minutes it asks to wait. Plat waits and retries, and anything left goes on the next run."],
  ["Some setup is made in Forma's settings.", "Issue types (like Plan template) and takeoff types are created in Forma's own settings pages; the API can read them but not make them."],
  ["RFIs don't send webhooks.", "Forma calls back for files and issues. RFIs are read along with every issue change, or with Refresh from Forma Build."],
  ["A locked file stays locked.", "While someone has a file reserved, nobody else can change its attributes, Plat included."],
];

const h2 = "border-b-2 border-ink pb-2 text-3xl font-semibold tracking-tight";
const SECTIONS = [["picture", "The big picture"], ["steps", "Step by step"], ["apis", "The APIs"], ["folders", "Folders"], ["attributes", "Custom attributes"], ["facts", "Good to know"]];

export default function HowItWorks() {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <h1 className="text-4xl font-semibold leading-[1.05] tracking-tight sm:text-[3.5rem]">How Plat works</h1>
      <p className="mt-5 max-w-3xl text-lg leading-relaxed sm:text-[19px]">
        Plat sits on top of Autodesk Forma. Forma keeps the files, their versions and who can open them. Plat keeps what
        is known about each plan, does the busy work between the library, communities and lots, and listens for changes.
        Everything on this page is what Plat actually calls and creates.
      </p>
      <nav aria-label="On this page" className="mt-7 flex flex-wrap gap-x-5 gap-y-2 border-y border-poche py-3 text-[15px]">
        {SECTIONS.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="underline decoration-npblue decoration-2 underline-offset-4 hover:decoration-ink">{label}</a>
        ))}
      </nav>

      <section aria-labelledby="picture" className="mt-14 scroll-mt-6">
        <h2 id="picture" className={h2}>The big picture</h2>
        <BigPicture />
        <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
          <div>
            <h3 className="text-lg font-semibold">Forma keeps</h3>
            <p className="mt-1 text-graphite">Files, versions, folders, permissions and locks, plus everything in Build: lots, homes, issues and RFIs.</p>
          </div>
          <div>
            <h3 className="text-lg font-semibold">Plat keeps</h3>
            <p className="mt-1 text-graphite">The plan data (rooms, facades, materials, options, cost), where each plan is used, health scores and review decisions, and a link to every file it put in Forma.</p>
          </div>
        </div>
      </section>

      <section aria-labelledby="steps" className="mt-16 scroll-mt-6">
        <h2 id="steps" className={h2}>Step by step</h2>
        <p className="mt-4 max-w-3xl text-graphite">A plan&apos;s path from the library to a sold lot, with what Plat creates in Forma at each step and the APIs it uses.</p>
        <ol className="mt-4">
          {STEPS.map((s, i) => (
            <li key={s.title} className="grid grid-cols-1 gap-x-8 gap-y-3 border-b border-[#e2e2e2] py-6 md:grid-cols-[16rem_minmax(0,1fr)_18rem]">
              <div className="flex items-start gap-3">
                <span className="lettering grid h-9 w-9 shrink-0 place-items-center bg-ink text-lg font-semibold text-paper">{i + 1}</span>
                <h3 className="pt-1 text-xl font-semibold leading-tight tracking-tight">{s.title}</h3>
              </div>
              <div className="flex gap-3">
                <Icon name={s.icon} size={24} className="mt-0.5 hidden shrink-0 sm:block" />
                <div>
                  <p>{s.text}</p>
                  <p className="mt-2 text-sm text-graphite"><span className="font-semibold text-ink">In Forma:</span> {s.forma}</p>
                </div>
              </div>
              <ul className="flex flex-wrap content-start gap-1.5" aria-label="APIs used">
                {s.apis.map((a) => <li key={a}><ApiChip name={a} /></li>)}
              </ul>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="apis" className="mt-16 scroll-mt-6">
        <h2 id="apis" className={h2}>The APIs</h2>
        <p className="mt-4 max-w-3xl text-graphite">
          All of these are Autodesk Platform Services APIs, called with the signed-in person&apos;s permissions unless noted.
          Open one to see the calls.
        </p>
        <ul className="mt-4">
          {APIS.map((a) => (
            <li key={a.name} id={slug(a.name)} className="scroll-mt-6 border-b border-[#e2e2e2]">
              <details className="group py-4">
                <summary className="grid grid-cols-1 cursor-pointer list-none gap-x-8 gap-y-1 md:grid-cols-[16rem_minmax(0,1fr)_auto] [&::-webkit-details-marker]:hidden">
                  <span className="font-semibold">{a.name}</span>
                  <span>{a.what}</span>
                  <span className="text-sm text-graphite underline decoration-npblue decoration-2 underline-offset-4 group-open:hidden">Show the calls</span>
                  <span className="hidden text-sm text-graphite underline decoration-npblue decoration-2 underline-offset-4 group-open:inline">Hide the calls</span>
                </summary>
                <ul className="mt-3 space-y-1 bg-trace p-4 font-mono text-[13px] leading-relaxed md:ml-[17rem]">
                  {a.calls.map((c) => <li key={c} className="break-words">{c}</li>)}
                </ul>
              </details>
            </li>
          ))}
        </ul>
        <h3 className="mt-10 text-xl font-semibold tracking-tight">Outside Autodesk</h3>
        <ul className="mt-2">
          {OUTSIDE.map((a) => (
            <li key={a.name} id={slug(a.name)} className="grid grid-cols-1 gap-x-8 gap-y-1 border-b border-[#e2e2e2] py-4 md:grid-cols-[16rem_minmax(0,1fr)]">
              <span className="font-semibold">{a.name}</span>
              <span>{a.what}</span>
            </li>
          ))}
        </ul>
      </section>

      <section aria-labelledby="folders" className="mt-16 scroll-mt-6">
        <h2 id="folders" className={h2}>Folders</h2>
        <p className="mt-4 max-w-3xl text-graphite">
          Plat creates the folders that are missing and never renames or deletes one, so it can run again safely. The
          folders marked blue are the ones Plat fills and puts its attributes on; the rest are there for your team.
        </p>
        <div className="mt-6 grid grid-cols-1 gap-10 lg:grid-cols-2">
          <div className="min-w-0">
            <h3 className="text-xl font-semibold tracking-tight">The plan library project</h3>
            <p className="mt-1 text-sm text-graphite">One project for the whole library, set up so architects can view and download and librarians can edit.</p>
            <Tree>
              <Node name="Project Files">
                {libraryTree.folders.map((f) => (
                  <Node key={f.name} name={f.name} managed={"attributes" in f} note={f.purpose}>
                    {f.role === "templates" && (
                      <Node name="<Division>" managed>
                        <Node name="<code> <Name>" managed>
                          <File name="<code>_<Name>_L.dwg" />
                          <File name="<code>_<Name>_sheets.pdf" />
                          <File name="PLAT-MONO.ctb" />
                          <Node name="Renderings" managed><File name="one approved rendering per facade" /></Node>
                          <Node name="Takeoff" managed><File name="<code>_<Name>_takeoff.xlsx" /></Node>
                        </Node>
                      </Node>
                    )}
                  </Node>
                ))}
              </Node>
            </Tree>
          </div>
          <div className="min-w-0">
            <h3 className="text-xl font-semibold tracking-tight">Each community project</h3>
            <p className="mt-1 text-sm text-graphite">Made from your community template project; Plat adds whatever the template doesn&apos;t have.</p>
            <Tree>
              <Node name="Project Files">
                {communityTree.folders.map((f) => (
                  <Node key={f.name} name={f.name} managed={"attributes" in f} note={"attributes" in f ? f.purpose : undefined}>
                    {f.role === "models" && (
                      <Node name="<code> <Name>" managed>
                        <File name="<COMMUNITY>_<code>_<Name>.dwg" />
                        <File name="<COMMUNITY>_<code>_<Name>_sheets.pdf" />
                      </Node>
                    )}
                    {f.role === "lots" && (
                      <Node name="Phase 1" managed>
                        <Node name="Block A" managed>
                          <Node name="Lot 01" managed>
                            <File name="P1-A-01_<code>_<Name>_<facade>_<swing>.dwg" />
                            <File name="..._plot-plan.pdf" />
                            <File name="..._permit-set.pdf" />
                          </Node>
                        </Node>
                      </Node>
                    )}
                  </Node>
                ))}
              </Node>
            </Tree>
          </div>
        </div>
        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-2">
          <div className="border border-ink p-5">
            <h3 className="text-lg font-semibold">In Forma Build, per community</h3>
            <dl className="mt-3 space-y-2 text-[15px]">
              <div><dt className="inline font-semibold">Locations: </dt><dd className="inline">Phase &gt; Block &gt; Lot, one node per homesite.</dd></div>
              <div><dt className="inline font-semibold">Assets: </dt><dd className="inline">a Homes category with one subcategory per model, and one home per sold lot.</dd></div>
              <div><dt className="inline font-semibold">Home stages: </dt><dd className="inline">Sold, Plans generated, Permitted, Under construction, Closed.</dd></div>
              <div><dt className="inline font-semibold">Home attributes: </dt><dd className="inline">Plan, Facade, Swing, Options, Address, Plat link.</dd></div>
            </dl>
          </div>
          <div className="border border-ink p-5">
            <h3 className="text-lg font-semibold">In Forma Takeoff, in the plan library project</h3>
            <dl className="mt-3 space-y-2 text-[15px]">
              <div><dt className="inline font-semibold">Classification: </dt><dd className="inline">Plat cost items, the same items the cost to build uses.</dd></div>
              <div><dt className="inline font-semibold">Packages: </dt><dd className="inline">one per plan, named &lt;code&gt; &lt;Name&gt;. An estimator adds the sheets and measures; Plat reads the result.</dd></div>
            </dl>
          </div>
        </div>
      </section>

      <section aria-labelledby="attributes" className="mt-16 scroll-mt-6">
        <h2 id="attributes" className={h2}>Custom attributes</h2>
        <p className="mt-4 max-w-3xl text-graphite">
          Custom attributes are how the plan data shows up in Forma itself, as columns you can sort, filter and search in
          Docs. Plat defines {attributes.definitions.length} of them on its folders and fills them in on every file it
          writes. When a drawing changes, Plat writes Heated SF, Beds, Baths, Garage and Revision back onto the new version.
        </p>
        <div className="mt-6 max-w-5xl overflow-x-auto">
          <table className="w-full border-collapse text-[15px]">
            <thead>
              <tr className="border-b-2 border-ink text-left align-bottom">
                <th scope="col" className="py-2 pr-4 font-semibold">Attribute</th>
                <th scope="col" className="hidden py-2 pr-4 font-semibold md:table-cell">Type</th>
                {KINDS.map(([, label]) => <th key={label} scope="col" className="w-16 py-2 text-center text-sm font-semibold leading-tight sm:w-24 sm:text-[15px]">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {attributes.definitions.map((d) => {
                const on = (attributes.appliesTo as Record<string, string[]>)[d.name] ?? [];
                return (
                  <tr key={d.name} className="border-b border-[#e2e2e2]">
                    <th scope="row" className="py-2 pr-4 text-left font-normal">
                      {d.name}
                      <span className="block text-sm text-graphite md:hidden">{typeLabel(d)}</span>
                    </th>
                    <td className="hidden py-2 pr-4 text-sm text-graphite md:table-cell">{typeLabel(d)}</td>
                    {KINDS.map(([k, label]) => (
                      <td key={k} className="py-2 text-center">
                        {on.includes(k) ? <span className="inline-block h-3 w-3 bg-ink" role="img" aria-label={`On ${label.toLowerCase()} files`} /> : <span className="sr-only">Not on {label.toLowerCase()} files</span>}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="facts" className="mt-16 scroll-mt-6">
        <h2 id="facts" className={h2}>Good to know</h2>
        <p className="mt-4 max-w-3xl text-graphite">How Forma behaves where it shaped the design, found by trying it on a real project.</p>
        <dl className="mt-4 grid grid-cols-1 gap-x-10 md:grid-cols-2">
          {FACTS.map(([t, d]) => (
            <div key={t} className="border-b border-[#e2e2e2] py-4">
              <dt className="font-semibold">{t}</dt>
              <dd className="mt-1 text-graphite">{d}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-8 text-graphite">
          Want to see it run? <Link href="/admin" className="text-ink underline decoration-npblue decoration-2 underline-offset-4 hover:decoration-ink">Forma setup</Link> walks
          through each step against your own hub.
        </p>
      </section>
    </main>
  );
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");
const KNOWN = new Set([...APIS, ...OUTSIDE].map((a) => a.name));

function ApiChip({ name }: { name: string }) {
  const outside = OUTSIDE.some((a) => a.name === name);
  const cls = `inline-block px-2 py-0.5 text-sm ${outside ? "border border-dashed border-graphite text-graphite" : "border border-ink"} hover:bg-npblue-tint`;
  return KNOWN.has(name) ? <a href={`#${slug(name)}`} className={cls}>{name}</a> : <span className={cls}>{name}</span>;
}

/** Plat, Forma and cloud AutoCAD, and which way the calls go. Boxes stack on a phone, arrows turn down. */
function BigPicture() {
  return (
    <div className="mt-6 grid grid-cols-1 items-stretch gap-4 md:grid-cols-[minmax(0,1fr)_11rem_minmax(0,1.5fr)]">
      <div className="border-2 border-ink p-5">
        <p className="flex items-center gap-2.5 text-2xl font-bold tracking-tight"><PlatMark size={28} />Plat</p>
        <ul className="mt-4 space-y-2.5 text-[15px]">
          <li><span className="font-semibold">Web app</span><span className="block text-graphite">Plan library, review, communities, lot sales</span></li>
          <li><span className="font-semibold">Database</span><span className="block text-graphite">Plans, rooms, facades, costs, findings, lineage</span></li>
          <li><span className="font-semibold">Drawing generator</span><span className="block text-graphite">Lot plans and plot plans for each sale</span></li>
        </ul>
      </div>

      <div className="flex flex-col justify-center gap-5 py-2 text-sm">
        <Arrow dir="right" label="Calls Forma's APIs, as you" />
        <Arrow dir="left" label="Forma calls back when a file or an issue changes" />
      </div>

      <div className="border-2 border-ink p-5">
        <p className="text-2xl font-bold tracking-tight">Autodesk Forma</p>
        <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div className="bg-trace p-4">
            <p className="font-semibold">Plan library project</p>
            <p className="mt-1 text-[15px] text-graphite">Docs: templates, renderings, takeoff workbooks. Takeoff: cost items and packages.</p>
          </div>
          <div className="bg-trace p-4">
            <p className="font-semibold">A project per community</p>
            <p className="mt-1 text-[15px] text-graphite">Docs: models and lot plans. Build: lots, homes, issues, RFIs.</p>
          </div>
        </div>
        <div className="mt-3 flex items-start gap-3 border border-dashed border-ink p-4">
          <Icon name="newVersion" size={22} className="mt-0.5 shrink-0" />
          <p className="text-[15px]"><span className="font-semibold">Cloud AutoCAD</span> <span className="text-graphite">(Automation API) opens, saves and reads drawings, so every drawing in Forma is a real DWG.</span></p>
        </div>
      </div>
    </div>
  );
}

function Arrow({ dir, label }: { dir: "left" | "right"; label: string }) {
  return (
    <div className="flex items-center gap-3 md:flex-col md:items-stretch md:gap-1.5">
      <svg viewBox="0 0 160 14" className="hidden h-3.5 w-full md:block" aria-hidden preserveAspectRatio="none">
        <path d={dir === "right" ? "M0 7H152M146 1l8 6-8 6" : "M160 7H8M14 1L6 7l8 6"} fill="none" stroke="var(--ink)" strokeWidth="1.75" />
      </svg>
      <svg viewBox="0 0 14 40" className="h-10 w-3.5 shrink-0 md:hidden" aria-hidden>
        <path d={dir === "right" ? "M7 0V32M1 26l6 8 6-8" : "M7 40V8M1 14l6-8 6 8"} fill="none" stroke="var(--ink)" strokeWidth="1.75" />
      </svg>
      <span className={dir === "right" ? "md:text-left" : "md:text-right"}>{label}</span>
    </div>
  );
}

function Tree({ children }: { children: React.ReactNode }) {
  return <ul className="mt-4 text-[15px]">{children}</ul>;
}

function Node({ name, managed, note, children }: { name: string; managed?: boolean; note?: string; children?: React.ReactNode }) {
  return (
    <li className="relative">
      <span className="flex items-baseline gap-2 py-1">
        <span className={`inline-block h-2.5 w-3 shrink-0 translate-y-px border border-ink ${managed ? "bg-npblue" : "bg-paper"}`} aria-hidden />
        <span className={managed ? "font-semibold" : ""}>{name}</span>
        {managed && <span className="sr-only">(Plat manages)</span>}
      </span>
      {note && <span className="-mt-0.5 mb-1 block pl-5 text-sm text-graphite">{note}</span>}
      {children && <ul className="ml-1.5 border-l border-poche pl-4">{children}</ul>}
    </li>
  );
}

function File({ name }: { name: string }) {
  return <li className="py-0.5 pl-5 font-mono text-[13px] text-graphite [overflow-wrap:anywhere]">{name}</li>;
}
