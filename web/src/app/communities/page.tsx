import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import {
  type Community, type CommunityModel, assetsFor, day, formaUrl, getApprovedRenderings, getCommunities, inForma, inProgress,
} from "@/lib/library";
import { link, LotMeter } from "../ui";

export const metadata: Metadata = { title: "Communities" };

const STATE_NAMES: Record<string, string> = {
  TX: "Texas", FL: "Florida", NC: "North Carolina", SC: "South Carolina", AL: "Alabama", GA: "Georgia", TN: "Tennessee",
  AZ: "Arizona", CO: "Colorado", CA: "California",
};
const STAGE: Record<string, string> = {
  saved: "saved in Plat", project: "project created", folders: "folders set up", models: "models copied", picture: "picture painted",
};

export default function CommunitiesPage({ searchParams }: PageProps<"/communities">) {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="condensed text-5xl font-semibold tracking-tight sm:text-6xl">Communities</h1>
          <p className="mt-3 max-w-2xl text-lg text-graphite">
            Where the library&apos;s plans are built. Communities in Forma run through Plat lot by lot; the directory
            shows which library plans the others offer.
          </p>
        </div>
        <Link href="/communities/new" className="inline-flex h-11 items-center bg-ink px-5 font-medium text-paper hover:bg-graphite">
          Onboard a community
        </Link>
      </div>
      <Suspense fallback={<p className="mt-8 text-graphite">Loading communities.</p>}>
        <Directory searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Directory({ searchParams }: { searchParams: PageProps<"/communities">["searchParams"] }) {
  const sp = await searchParams;
  const pick = (Array.isArray(sp.state) ? sp.state[0] : sp.state) ?? "";
  const [all, renderings] = await Promise.all([getCommunities(), getApprovedRenderings()]);
  const live = all.filter(inForma).sort((a, b) => (b.onboarded_at ?? b.created_at).localeCompare(a.onboarded_at ?? a.created_at));
  const started = all.filter(inProgress);
  const states = [...new Set(all.map((c) => c.state ?? "–"))].sort((a, b) => count(all, b) - count(all, a));
  const shown = all.filter((c) => !pick || c.state === pick);
  const byState = new Map<string, Community[]>();
  for (const c of shown) byState.set(c.state ?? "–", [...(byState.get(c.state ?? "–") ?? []), c]);
  const picture = (m: CommunityModel) => {
    const r = Object.values(renderings[m.plan_code] ?? {})[0];
    if (r) return { src: r, rendering: true };
    const e = Object.values(assetsFor(m.plan_code).elevations)[0];
    return e ? { src: e.src, rendering: false } : null;
  };
  return (
    <>
      <section className="mt-10" aria-labelledby="forma">
        <h2 id="forma" className="condensed border-b border-ink pb-2 text-2xl font-semibold">
          In Forma <span className="font-normal text-graphite">{live.length}</span>
        </h2>
        {live.length ? (
          <ul className="mt-6 flex flex-col gap-12">
            {live.map((c) => <FormaCard key={c.id} c={c} picture={picture} />)}
          </ul>
        ) : (
          <p className="mt-4 text-graphite">No community is in Forma yet. Onboard one to create its project.</p>
        )}
        {started.length > 0 && (
          <div className="mt-10 border-l-4 border-npblue pl-4">
            <h3 className="condensed text-xl font-semibold">Onboarding not finished</h3>
            <ul className="mt-1">
              {started.map((c) => (
                <li key={c.id}>
                  {c.name}{c.city ? `, ${c.city} ${c.state ?? ""}` : ""}: {STAGE[c.onboarding_stage ?? ""] ?? c.onboarding_stage}.{" "}
                  <Link href={`/communities/new?from=${c.slug}`} className={link}>Continue onboarding</Link>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>

      <section className="mt-16" aria-labelledby="directory">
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
            <div className="overflow-x-auto">
              <table className="mt-2 w-full min-w-[40rem] text-left">
                <thead className="text-sm text-graphite">
                  <tr className="border-b border-ink">
                    <th className="py-2 font-normal">Community</th>
                    <th className="py-2 font-normal">City</th>
                    <th className="hidden py-2 font-normal md:table-cell">Metro</th>
                    <th className="py-2 font-normal">Library plans offered</th>
                    <th className="py-2 text-right font-normal"><span className="sr-only">Forma</span></th>
                  </tr>
                </thead>
                <tbody>
                  {cs.sort((a, b) => (a.metro ?? "").localeCompare(b.metro ?? "") || a.name.localeCompare(b.name)).map((c) => (
                    <tr key={c.id} className="border-b border-poche/60 align-top">
                      <td className="py-2">
                        <Link href={`/communities/${c.slug}`} className={link}>{c.name}</Link>
                      </td>
                      <td className="py-2">{c.city}</td>
                      <td className="hidden py-2 text-graphite md:table-cell">{c.metro ?? c.division.name}</td>
                      <td className="py-2 text-graphite">
                        {c.models.map((m, i) => (
                          <span key={m.plan_code}>{i > 0 && ", "}
                            <Link href={`/plans/${m.plan_code}`} className="hover:text-ink hover:underline">{m.plan_name}</Link>
                          </span>
                        ))}
                      </td>
                      <td className="whitespace-nowrap py-2 pl-4 text-right text-sm">
                        {inForma(c) ? <span className="bg-npblue px-1.5 py-0.5">In Forma</span>
                          : inProgress(c) ? <Link href={`/communities/new?from=${c.slug}`} className={link}>Continue</Link>
                          : <Link href={`/communities/new?from=${c.slug}`} className="text-graphite hover:text-ink hover:underline">Onboard</Link>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ))}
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

/** A community in Forma: its picture beside a title block of what's there now (homesites, models, project). */
function FormaCard({ c, picture }: { c: Community; picture: (m: CommunityModel) => { src: string; rendering: boolean } | null }) {
  const url = formaUrl(c);
  const building = c.lots.filter((l) => l.status === "started").length;
  return (
    <li className="grid border border-ink lg:grid-cols-[7fr_5fr]">
      <Link href={`/communities/${c.slug}`} className="group relative block aspect-video overflow-hidden bg-trace lg:aspect-auto lg:min-h-[22rem]"
        aria-label={`${c.name} community page`}>
        {c.picture_url ? (
          <>
            <Image src={c.picture_url} alt="" fill sizes="(min-width: 1024px) 58vw, 100vw" className="object-cover transition-transform duration-500 motion-safe:group-hover:scale-[1.02]" />
            <span className="absolute bottom-0 left-0 bg-paper/90 px-2 py-0.5 text-xs">Illustration</span>
          </>
        ) : (
          <span className="absolute inset-0 grid place-items-center p-6 text-center text-graphite">No picture yet. Paint one on the community page.</span>
        )}
      </Link>
      <div className="flex flex-col border-t border-ink lg:border-l lg:border-t-0">
        <div className="p-5">
          <p className="text-sm text-graphite">{c.division.name} division{c.code ? `, code ${c.code}` : ""}</p>
          <h3 className="condensed mt-1 text-4xl font-semibold leading-none tracking-tight">
            <Link href={`/communities/${c.slug}`} className="hover:underline hover:decoration-npblue hover:decoration-4 hover:underline-offset-4">{c.name}</Link>
          </h3>
          <p className="mt-2">{[c.address_line, c.city && `${c.city}, ${c.state ?? ""}`, c.postal_code].filter(Boolean).join(", ")}</p>
          <div className="mt-5"><LotMeter c={c} /></div>
          {building > 0 && <p className="mt-1 text-sm text-graphite">{building} under construction</p>}
        </div>
        <div className="border-t border-ink p-5">
          <p className="text-sm text-graphite">{c.models.length} {c.models.length === 1 ? "model" : "models"}</p>
          <ul className="mt-2 grid grid-cols-4 gap-2">
            {c.models.slice(0, 8).map((m) => {
              const p = picture(m);
              return (
                <li key={m.plan_code}>
                  <Link href={`/plans/${m.plan_code}`} className="group block" title={`${m.plan_name} ${m.plan_code}`}>
                    <span className="relative block aspect-[3/2] overflow-hidden border border-poche bg-paper group-hover:border-ink">
                      {p && (p.rendering
                        ? <Image src={p.src} alt="" fill sizes="8rem" className="object-cover" />
                        // eslint-disable-next-line @next/next/no-img-element -- static drawing exports
                        : <img src={p.src} alt="" className="h-full w-full object-contain p-1" />)}
                    </span>
                    <span className="mt-1 block truncate text-sm group-hover:underline">{m.plan_name}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
        <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-ink p-5 text-sm">
          {url && <a href={url} target="_blank" rel="noreferrer" className={link}>Open in Forma</a>}
          <Link href={`/communities/${c.slug}`} className={link}>Community page</Link>
          {c.onboarded_at && <span className="ml-auto text-graphite">Onboarded {day(c.onboarded_at)}</span>}
        </div>
      </div>
    </li>
  );
}
