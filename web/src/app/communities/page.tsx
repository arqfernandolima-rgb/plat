import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { type Community, getCommunities } from "@/lib/library";
import { link, LotBar } from "../ui";

export const metadata: Metadata = { title: "Communities" };

const STATE_NAMES: Record<string, string> = {
  TX: "Texas", FL: "Florida", NC: "North Carolina", SC: "South Carolina", AL: "Alabama", GA: "Georgia",
};

export default function CommunitiesPage({ searchParams }: PageProps<"/communities">) {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-10 sm:px-6">
      <h1 className="condensed text-5xl font-semibold tracking-tight sm:text-6xl">Communities</h1>
      <p className="mt-3 max-w-2xl text-lg text-graphite">
        Where the library&apos;s plans are built. Communities with an ACC project are run through Plat, lot by lot; the
        rest come from the builder&apos;s public listings and show which plans each one offers.
      </p>
      <Suspense fallback={<p className="mt-8 text-graphite">Loading communities.</p>}>
        <Directory searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Directory({ searchParams }: { searchParams: PageProps<"/communities">["searchParams"] }) {
  const sp = await searchParams;
  const pick = (Array.isArray(sp.state) ? sp.state[0] : sp.state) ?? "";
  const all = await getCommunities();
  const projects = all.filter((c) => c.acc_project_id);
  const states = [...new Set(all.map((c) => c.state ?? "–"))].sort((a, b) => count(all, b) - count(all, a));
  const shown = all.filter((c) => !pick || c.state === pick);
  const byState = new Map<string, Community[]>();
  for (const c of shown) byState.set(c.state ?? "–", [...(byState.get(c.state ?? "–") ?? []), c]);
  return (
    <>
      {projects.length > 0 && (
        <section className="mt-10" aria-labelledby="projects">
          <h2 id="projects" className="condensed border-b border-ink pb-2 text-2xl font-semibold">
            ACC projects <span className="font-normal text-graphite">{projects.length}</span>
          </h2>
          <ul className="mt-4 grid gap-6 md:grid-cols-2">
            {projects.map((c) => <ProjectCard key={c.id} c={c} />)}
          </ul>
        </section>
      )}
      <section className="mt-14" aria-labelledby="directory">
        <h2 id="directory" className="condensed border-b border-ink pb-2 text-2xl font-semibold">
          Directory <span className="font-normal text-graphite">{all.length} communities in {states.length} states</span>
        </h2>
        <nav aria-label="State" className="mt-4 flex flex-wrap gap-2">
          <StateLink state="" label={`All ${all.length}`} on={!pick} />
          {states.map((s) => <StateLink key={s} state={s} label={`${STATE_NAMES[s] ?? s} ${count(all, s)}`} on={pick === s} />)}
        </nav>
        {[...byState.entries()].map(([state, cs]) => (
          <div key={state} className="mt-8">
            <h3 className="condensed text-xl font-semibold">{STATE_NAMES[state] ?? state}</h3>
            <table className="mt-2 w-full text-left">
              <thead className="text-sm text-graphite">
                <tr className="border-b border-ink">
                  <th className="py-2 font-normal">Community</th>
                  <th className="py-2 font-normal">City</th>
                  <th className="hidden py-2 font-normal md:table-cell">Metro</th>
                  <th className="py-2 font-normal">Library plans offered</th>
                </tr>
              </thead>
              <tbody>
                {cs.sort((a, b) => (a.metro ?? "").localeCompare(b.metro ?? "") || a.name.localeCompare(b.name)).map((c) => (
                  <tr key={c.id} className="border-b border-poche/60 align-top">
                    <td className="py-2">
                      <Link href={`/communities/${c.slug}`} className={link}>{c.name}</Link>
                      {c.acc_project_id && <span className="ml-2 bg-npblue px-1.5 py-0.5 text-sm">ACC project</span>}
                    </td>
                    <td className="py-2">{c.city}</td>
                    <td className="hidden py-2 text-graphite md:table-cell">{c.metro}</td>
                    <td className="py-2 text-graphite">
                      {c.models.map((m, i) => (
                        <span key={m.plan_code}>{i > 0 && ", "}
                          <Link href={`/plans/${m.plan_code}`} className="hover:text-ink hover:underline">{m.plan_name}</Link>
                        </span>
                      ))}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ))}
        <p className="mt-8 text-sm text-graphite">
          Communities without an ACC project come from the builder&apos;s public plan listings (checked December 2026);
          each links to its listing.
        </p>
      </section>
    </>
  );
}

const count = (all: Community[], s: string) => all.filter((c) => (c.state ?? "–") === s).length;

function StateLink({ state, label, on }: { state: string; label: string; on: boolean }) {
  return (
    <Link href={state ? `/communities?state=${state}` : "/communities"} aria-current={on ? "page" : undefined}
      className={`border px-3 py-1 text-sm ${on ? "border-ink bg-ink text-paper" : "border-poche hover:border-ink"}`}>
      {label}
    </Link>
  );
}

function ProjectCard({ c }: { c: Community }) {
  return (
    <li className="border border-ink p-5">
      <div className="flex items-baseline justify-between gap-3">
        <h3 className="condensed text-3xl font-semibold tracking-tight">
          <Link href={`/communities/${c.slug}`} className="hover:underline hover:decoration-npblue hover:decoration-4 hover:underline-offset-4">{c.name}</Link>
        </h3>
        <span className="text-graphite">{c.city}, {c.state}</span>
      </div>
      <p className="mt-1 text-graphite">
        {c.models.length} models: {c.models.map((m) => m.plan_name).join(", ")}
      </p>
      <p className="condensed mt-4 text-lg">{c.lots.length} lots sold</p>
      <div className="mt-2"><LotBar c={c} /></div>
    </li>
  );
}
