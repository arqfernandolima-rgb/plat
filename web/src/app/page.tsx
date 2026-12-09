import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import {
  type Activity, type Community, type Template, getActivity, getCommunities, getLibrary, needsReview,
  openIssues, shortDay,
} from "@/lib/library";
import { link, LotMeter, Score } from "./ui";

const KIND: Record<string, string> = {
  audit_run: "Audit", review_decided: "Decision", rendering_approved: "Rendering", plan_added: "New plan", plan_revised: "Revision",
  plan_submitted: "For review", plan_released: "Released", community_added: "Community", models_adopted: "Models",
  lot_sold: "Lot sold", lot_plan_generated: "Lot plan", field_issue: "From the field", takeoff_measured: "Takeoff",
  forma_version: "New version", cost_update: "Cost update", community_onboarded: "Community",
};
/** The legend square beside each kind in the feed: Forma round trips blue, the field yellow, sales green. */
const MARK: Record<string, string> = {
  forma_version: "bg-npblue", cost_update: "bg-npblue", takeoff_measured: "bg-npblue", field_issue: "bg-caution",
  lot_sold: "bg-ok", lot_plan_generated: "bg-ok", plan_added: "bg-ink", community_onboarded: "bg-ink",
};
/** Kinds that come in runs (a review session approves dozens of renderings): three or more in a row fold into one row. */
const FOLD: Record<string, (n: number) => string> = { rendering_approved: (n) => `${n} renderings approved` };
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
const hover = "hover:underline hover:decoration-npblue hover:decoration-2 hover:underline-offset-4";

export default function HomePage() {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-10 sm:px-6">
      <Suspense fallback={<h1 className="condensed text-5xl font-semibold tracking-tight sm:text-6xl">Home</h1>}>
        <Overview />
      </Suspense>
    </main>
  );
}

async function Overview() {
  const [{ templates }, communities, activity] = await Promise.all([getLibrary(), getCommunities(), getActivity(60)]);
  const review = templates.filter(needsReview);
  const projects = communities.filter((c) => c.acc_project_id);
  const latest = activity.length ? Date.parse(activity[0].at) : 0; // "now" = the latest event, so the page stays cacheable
  const lots = projects.flatMap((c) => c.lots);
  const recent = lots.filter((l) => l.sold_at && latest - Date.parse(l.sold_at) <= 30 * 86400e3).length;
  const bands = { complete: 0, gaps: 0, incomplete: 0 };
  for (const t of templates) if (t.health) bands[t.health.band] += 1;

  const num = (n: number, href: string, label: string) => (
    <Link href={href} className="underline decoration-npblue decoration-4 underline-offset-[0.12em] hover:decoration-ink">{n} {label}</Link>
  );
  return (
    <>
      <h1 className="condensed max-w-5xl text-4xl font-semibold leading-[1.05] tracking-tight text-balance sm:text-6xl">
        {num(templates.length, "/plans", "plans")} in the library, {num(review.length, "/plans/review", "waiting for review")}.{" "}
        {num(projects.length, "/communities", projects.length === 1 ? "community" : "communities")} in Forma
        {lots.length ? <>, {num(lots.length, projects[0] ? `/communities/${projects[0].slug}` : "/communities", "homes sold")}</> : null}.
      </h1>
      <p className="mt-5 max-w-3xl text-lg leading-relaxed">
        Plat is a plan library for production homebuilders. Every template plan lives in Autodesk Forma with its drawings,
        facades, renderings and cost to build. Plat finds the duplicates and the gaps, carries each plan from template to
        community to lot, and picks up what changes in Forma on its own: a drawing saved in AutoCAD, a price changed in a
        takeoff.
      </p>
      {activity[0] && (
        <p className="mt-4 max-w-3xl text-graphite">
          Latest: {activity[0].href ? <Link href={activity[0].href} className={`text-ink ${hover}`}>{activity[0].title}</Link> : activity[0].title},{" "}
          {shortDay(activity[0].at)} at {time(activity[0].at)}{activity[0].actor ? ` by ${activity[0].actor}` : ""}.
          {recent ? ` ${recent} homes sold in the last 30 days.` : ""}
        </p>
      )}

      <div className="mt-12 grid gap-x-12 gap-y-14 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <section aria-labelledby="feed">
          <h2 id="feed" className="condensed border-b border-ink pb-2 text-2xl font-semibold">What changed</h2>
          <Feed items={activity} />
        </section>

        <div className="flex flex-col gap-12">
          {projects.length > 0 && (
            <section aria-labelledby="projects">
              <h2 id="projects" className="condensed border-b border-ink pb-2 text-2xl font-semibold">Active projects</h2>
              <ul className="mt-4 space-y-6">
                {projects.map((c) => <ProjectCard key={c.id} c={c} />)}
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
            <Health bands={bands} total={templates.length} />
          </section>
        </div>
      </div>
    </>
  );
}

function ProjectCard({ c }: { c: Community }) {
  return (
    <li>
      <Link href={`/communities/${c.slug}`} className="group block">
        {c.picture_url && (
          <span className="relative block aspect-[16/9] overflow-hidden border border-ink bg-trace">
            <Image src={c.picture_url} alt="" fill sizes="24rem" className="object-cover transition-transform duration-500 motion-safe:group-hover:scale-[1.03]" />
          </span>
        )}
        <span className="mt-2 flex items-baseline justify-between gap-3">
          <span className="condensed text-2xl font-semibold group-hover:underline group-hover:decoration-npblue group-hover:decoration-4 group-hover:underline-offset-4">{c.name}</span>
          <span className="text-sm text-graphite">{c.city}, {c.state}</span>
        </span>
      </Link>
      <p className="mb-2 text-sm text-graphite">{c.models.length} models: {c.models.map((m) => m.plan_name).join(", ")}</p>
      <LotMeter c={c} />
    </li>
  );
}

function Health({ bands, total }: { bands: Record<"complete" | "gaps" | "incomplete", number>; total: number }) {
  const parts = [["complete", "Complete", "85 and up", "bg-ink"], ["gaps", "Gaps", "60 to 84", "bg-poche"], ["incomplete", "Incomplete", "under 60", "bg-alert"]] as const;
  return (
    <>
      <div className="mt-4 flex h-4 border border-ink" role="img"
        aria-label={parts.map(([b, label]) => `${bands[b]} ${label.toLowerCase()}`).join(", ")}>
        {parts.map(([b, , , shade]) => bands[b] ? <span key={b} className={`${shade} border-r border-paper last:border-r-0`} style={{ width: `${(bands[b] / Math.max(1, total)) * 100}%` }} /> : null)}
      </div>
      <ul className="mt-3 space-y-1.5">
        {parts.map(([b, label, range, shade]) => (
          <li key={b} className="flex items-center gap-2">
            <span className={`inline-block h-3 w-3 border border-ink ${shade}`} aria-hidden />
            <Link href={`/plans?health=${b}`} className={link}>{label}</Link>
            <span className="text-sm text-graphite">{range}</span>
            <span className="condensed ml-auto text-lg">{bands[b]}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-graphite">Out of 100: drawings, drawing standard, metadata, renderings and cost.</p>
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
                <li key={i} className="grid grid-cols-[4.5rem_1fr] items-start gap-3 border-b border-poche/60 py-3 sm:grid-cols-[4.5rem_7rem_1fr]">
                  <span className="condensed pt-0.5 text-graphite">{folded ? `${time(run[run.length - 1].at)}–${time(a.at)}` : time(a.at)}</span>
                  <span className="hidden items-center gap-1.5 pt-1 text-sm text-graphite sm:flex">
                    <span className={`inline-block h-2.5 w-2.5 shrink-0 border border-ink ${MARK[a.kind] ?? "bg-paper"}`} aria-hidden />
                    {KIND[a.kind] ?? a.kind}
                  </span>
                  {folded ? (
                    <details className="min-w-0">
                      <summary className="cursor-pointer">{FOLD[a.kind](run.length)}</summary>
                      <ul className="mt-1 text-sm">
                        {run.map((x, j) => (
                          <li key={j}>
                            {x.href ? <Link href={x.href} className={hover}>{x.title}</Link> : x.title}
                            {x.actor && <span className="text-graphite">, {x.actor}</span>}
                          </li>
                        ))}
                      </ul>
                    </details>
                  ) : (
                    <span className="min-w-0">
                      {a.href ? <Link href={a.href} className={hover}>{a.title}</Link> : a.title}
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
