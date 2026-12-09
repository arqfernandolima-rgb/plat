import Link from "next/link";
import { Suspense } from "react";
import {
  type Activity, type Template, getActivity, getCommunities, getLibrary, needsReview, openIssues, shortDay,
} from "@/lib/library";
import { link, LotBar, Score } from "./ui";

const KIND: Record<string, string> = {
  audit_run: "Audit", review_decided: "Decision", rendering_approved: "Rendering", plan_added: "New plan", plan_revised: "Revision",
  plan_submitted: "For review", plan_released: "Released", community_added: "Community", models_adopted: "Models",
  lot_sold: "Lot sold", lot_plan_generated: "Lot plan", field_issue: "From the field", takeoff_measured: "Takeoff",
  forma_version: "New version", cost_update: "Cost update", community_onboarded: "Community",
};
/** Kinds that come in runs (a review session approves dozens of renderings): three or more in a row fold into one row. */
const FOLD: Record<string, (n: number) => string> = { rendering_approved: (n) => `${n} renderings approved` };
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });

export default function HomePage() {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-10 sm:px-6">
      <h1 className="condensed text-5xl font-semibold tracking-tight sm:text-6xl">Home</h1>
      <Suspense fallback={<p className="mt-8 text-graphite">Loading.</p>}>
        <Overview />
      </Suspense>
    </main>
  );
}

async function Overview() {
  const [{ templates }, communities, activity] = await Promise.all([getLibrary(), getCommunities(), getActivity(60)]);
  const review = templates.filter(needsReview);
  const projects = communities.filter((c) => c.acc_project_id);
  const states = new Set(communities.map((c) => c.state));
  const latest = activity.length ? Date.parse(activity[0].at) : 0; // "now" = the latest event, so the page stays cacheable
  const lots = communities.flatMap((c) => c.lots);
  const recent = lots.filter((l) => l.sold_at && latest - Date.parse(l.sold_at) <= 30 * 86400e3).length;
  const bands = { complete: 0, gaps: 0, incomplete: 0 };
  for (const t of templates) if (t.health) bands[t.health.band] += 1;
  const numbers: [string, string, string, string?][] = [
    ["Plans in the library", String(templates.length), `${templates.filter((t) => t.status === "released").length} released`, "/plans"],
    ["Need review", String(review.length), "duplicates and gaps", "/plans/review"],
    ["Communities", String(communities.length), `${states.size} states, ${projects.length} in Forma`, "/communities"],
    ["Lots sold, last 30 days", String(recent), `${lots.length} sold in all`, projects[0] ? `/communities/${projects[0].slug}` : undefined],
  ];
  return (
    <>
      <dl className="mt-8 grid grid-cols-2 border-y border-ink lg:grid-cols-4">
        {numbers.map(([k, v, sub, href]) => (
          <div key={k} className="border-poche py-4 pr-4 odd:border-r lg:border-r lg:last:border-r-0 [&:not(:nth-child(odd))]:pl-4 lg:[&:not(:first-child)]:pl-4">
            <dt className="text-sm text-graphite">{k}</dt>
            <dd className="condensed text-5xl font-semibold leading-tight">
              {href ? <Link href={href} className="hover:underline hover:decoration-npblue hover:decoration-4 hover:underline-offset-4">{v}</Link> : v}
            </dd>
            <dd className="text-sm text-graphite">{sub}</dd>
          </div>
        ))}
      </dl>

      <div className="mt-12 grid gap-x-12 gap-y-14 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section aria-labelledby="feed">
          <h2 id="feed" className="condensed border-b border-ink pb-2 text-2xl font-semibold">What changed</h2>
          <Feed items={activity} />
        </section>

        <div className="flex flex-col gap-12">
          {projects.length > 0 && (
            <section aria-labelledby="projects">
              <h2 id="projects" className="condensed border-b border-ink pb-2 text-2xl font-semibold">Active projects</h2>
              <ul>
                {projects.map((c) => (
                  <li key={c.id} className="border-b border-poche py-4">
                    <p className="flex items-baseline justify-between gap-3">
                      <Link href={`/communities/${c.slug}`} className="condensed text-2xl font-semibold hover:underline hover:decoration-npblue hover:decoration-4 hover:underline-offset-4">{c.name}</Link>
                      <span className="text-sm text-graphite">{c.city}, {c.state}</span>
                    </p>
                    <p className="mb-3 text-sm text-graphite">{c.models.length} models, {c.lots.length} lots sold</p>
                    <LotBar c={c} />
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="review">
            <h2 id="review" className="condensed flex items-baseline justify-between border-b border-ink pb-2 text-2xl font-semibold">
              Needs review <Link href="/plans/review" className={`text-base font-normal ${link}`}>All {review.length}</Link>
            </h2>
            <ul>
              {review.slice(0, 6).map((t) => <ReviewRow key={t.id} t={t} />)}
            </ul>
          </section>

          <section aria-labelledby="health">
            <h2 id="health" className="condensed border-b border-ink pb-2 text-2xl font-semibold">Library health</h2>
            <ul className="mt-3 space-y-2">
              {([["complete", "Complete", "85 and up"], ["gaps", "Gaps", "60 to 84"], ["incomplete", "Incomplete", "under 60"]] as const).map(([b, label, range]) => (
                <li key={b} className="grid grid-cols-[6rem_1fr_2rem] items-center gap-3">
                  <Link href={`/plans?health=${b}`} className={link}>{label}</Link>
                  <span className="relative h-3 border border-ink" title={range}>
                    <span className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${(bands[b] / Math.max(1, templates.length)) * 100}%` }} />
                  </span>
                  <span className="condensed text-right text-lg">{bands[b]}</span>
                </li>
              ))}
            </ul>
            <p className="mt-3 text-sm text-graphite">Renderings add 15 points per plan once they are approved.</p>
          </section>
        </div>
      </div>
    </>
  );
}

function ReviewRow({ t }: { t: Template }) {
  const issues = openIssues(t);
  const dup = issues.find((f) => f.rule === "DUP-CANDIDATE");
  return (
    <li className="border-b border-poche/60 py-3">
      <p className="flex items-baseline justify-between gap-3">
        <Link href={`/plans/${t.plan_code}`} className={link}>{t.plan_name} {t.plan_code}</Link>
        <Score health={t.health} size="sm" />
      </p>
      <p className="text-sm text-graphite">
        {dup ? `Same base plan as ${dup.details.other_name} (${dup.details.other_division})`
          : issues[0]?.message.replace(/^Completeness \d+ of 100: /, "Missing: ")}
        {issues.length > 1 ? `, ${issues.length - 1} more` : ""}
      </p>
    </li>
  );
}

/** Consecutive items of a foldable kind, three or more, as one run; everything else on its own. */
function runs(acts: Activity[]): Activity[][] {
  const out: Activity[][] = [];
  for (const a of acts) {
    const last = out[out.length - 1];
    if (last && FOLD[a.kind] && last[0].kind === a.kind) last.push(a);
    else out.push([a]);
  }
  return out.flatMap((r) => (r.length >= 3 ? [r] : r.map((a) => [a])));
}

function Feed({ items }: { items: Activity[] }) {
  const days = new Map<string, Activity[]>();
  for (const a of items) days.set(shortDay(a.at), [...(days.get(shortDay(a.at)) ?? []), a]);
  return (
    <ol>
      {[...days.entries()].map(([d, acts]) => (
        <li key={d} className="mt-6">
          <h3 className="condensed text-lg font-semibold text-graphite">{d}</h3>
          <ol className="mt-1 border-t border-poche">
            {runs(acts).map((run, i) => {
              const a = run[0];
              const folded = run.length > 1;
              return (
                <li key={i} className="grid grid-cols-[5.5rem_1fr] gap-3 border-b border-poche/60 py-3 sm:grid-cols-[5.5rem_6.5rem_1fr]">
                  <span className="condensed text-graphite">{folded ? `${time(run[run.length - 1].at)}–${time(a.at)}` : time(a.at)}</span>
                  <span className="hidden text-sm text-graphite sm:block">{KIND[a.kind] ?? a.kind}</span>
                  {folded ? (
                    <details className="min-w-0">
                      <summary className="cursor-pointer">{FOLD[a.kind](run.length)}</summary>
                      <ul className="mt-1 text-sm">
                        {run.map((x, j) => (
                          <li key={j}>
                            {x.href ? <Link href={x.href} className="hover:underline hover:decoration-npblue hover:decoration-2 hover:underline-offset-4">{x.title}</Link> : x.title}
                            {x.actor && <span className="text-graphite">, {x.actor}</span>}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : (
                    <span className="min-w-0">
                      {a.href ? <Link href={a.href} className="hover:underline hover:decoration-npblue hover:decoration-2 hover:underline-offset-4">{a.title}</Link> : a.title}
                      {a.detail && <span className="block text-sm text-graphite">{a.detail}</span>}
                      {a.actor && <span className="block text-sm text-graphite">{a.actor}</span>}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}
