import Link from "next/link";
import { Suspense } from "react";
import {
  type Activity, type Community, type CommunityHealth, type Template, getActivity, getCommunities, getCommunityHealth,
  getLibrary, needsReview, openIssues, shortDay,
} from "@/lib/library";
import { Icon, type IconName } from "./icons";
import { link, LotMeter } from "./ui";

/** Each kind in the feed: its icon, the tint behind it (Forma round trips blue, the field yellow, sales green) and a
 * name for screen readers. */
const KIND: Record<string, [IconName, string, string]> = {
  forma_version: ["newVersion", "bg-npblue-tint", "New version"],
  cost_update: ["cost", "bg-npblue-tint", "Cost update"],
  takeoff_measured: ["takeoff", "bg-npblue-tint", "Takeoff"],
  field_issue: ["field", "bg-caution-tint", "From the field"],
  lot_sold: ["lotSold", "bg-ok-tint", "Lot sold"],
  lot_plan_generated: ["lotSold", "bg-ok-tint", "Lot plan"],
  rendering_approved: ["rendering", "bg-trace", "Rendering"],
  plan_added: ["library", "bg-trace", "New plan"],
  plan_released: ["library", "bg-trace", "Released"],
  plan_revised: ["newVersion", "bg-trace", "Revision"],
  plan_submitted: ["review", "bg-trace", "For review"],
  review_decided: ["review", "bg-trace", "Decision"],
  audit_run: ["review", "bg-trace", "Audit"],
  community_added: ["community", "bg-trace", "Community"],
  community_onboarded: ["community", "bg-trace", "Community"],
  models_adopted: ["community", "bg-trace", "Models"],
};
const kindOf = (k: string): [IconName, string, string] => KIND[k] ?? ["library", "bg-trace", k];
/** Kinds that come in runs (a review session approves dozens of renderings): three or more in a row fold into one row. */
const FOLD: Record<string, (n: number) => string> = { rendering_approved: (n) => `${n} renderings approved` };
const time = (iso: string) => new Date(iso).toLocaleTimeString("en-US", { hour: "numeric", minute: "2-digit", timeZone: "America/New_York" });
const hover = "hover:underline hover:decoration-npblue hover:decoration-2 hover:underline-offset-4";
const h2 = "border-b-2 border-ink pb-2 text-2xl font-semibold tracking-tight";

export default function HomePage() {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-10 sm:px-6 sm:pt-14">
      <Suspense fallback={<Headline />}>
        <Overview />
      </Suspense>
    </main>
  );
}

function Headline() {
  return (
    <h1 className="text-4xl font-semibold leading-[1.05] tracking-tight sm:text-[3.5rem]">
      Every plan,<br />from template to lot.
    </h1>
  );
}

async function Overview() {
  const [{ templates }, communities, activity] = await Promise.all([getLibrary(), getCommunities(), getActivity(30)]);
  const review = templates.filter(needsReview);
  const projects = communities.filter((c) => c.acc_project_id);
  const health = (await Promise.all(projects.map((c) => getCommunityHealth(c.slug)))).filter((h): h is CommunityHealth => !!h);
  const lots = projects.flatMap((c) => c.lots);
  const bands = { complete: 0, gaps: 0, incomplete: 0 };
  for (const t of templates) if (t.health) bands[t.health.band] += 1;

  const stats: [number, string, string][] = [
    [templates.length, "plans", "/plans"],
    [review.length, "to review", "/plans/review"],
    [projects.length, projects.length === 1 ? "community in Forma" : "communities in Forma", "/communities"],
    [lots.length, "homes sold", projects[0] ? `/communities/${projects[0].slug}` : "/communities"],
  ];
  return (
    <>
      <section className="grid gap-x-14 gap-y-10 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <div className="min-w-0">
          <Headline />
          <p className="mt-6 max-w-2xl text-lg leading-relaxed sm:text-[19px]">
            Plat keeps a homebuilder&apos;s plan library in Autodesk Forma: drawings, facades, renderings and cost to build
            for every template. It cleans up copies and gaps, carries plans into communities and sold lots, and follows
            what people change in Forma.
          </p>
          <div className="mt-7 flex flex-wrap gap-3">
            <Link href="/plans" className="inline-flex min-h-12 items-center bg-ink px-5 font-semibold text-paper hover:bg-[#2a2a2a]">
              Open the plan library
            </Link>
            <Link href="/communities/new" className="inline-flex min-h-12 items-center border-[1.5px] border-ink px-5 font-semibold hover:bg-trace">
              Onboard a community
            </Link>
          </div>
          <ul className="mt-10 grid grid-cols-2 border-t border-ink sm:grid-cols-4">
            {stats.map(([n, label, href]) => (
              <li key={label} className="pr-3 pt-3">
                <Link href={href} className="group block">
                  <span className="lettering text-3xl font-semibold group-hover:underline group-hover:decoration-npblue group-hover:decoration-4 group-hover:underline-offset-4">{n}</span>{" "}
                  <span className="text-[15px] text-graphite">{label}</span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
        <Today health={health} review={review} templates={templates} />
      </section>

      <section aria-labelledby="works" className="mt-16">
        <h2 id="works" className="text-2xl font-semibold tracking-tight">What Plat does</h2>
        <div className="mt-5 grid gap-8 md:grid-cols-3">
          {([
            ["review", "Cleans up the library", "Finds copies across divisions and plans that aren't finished, and scores every plan out of 100."],
            ["community", "Carries plans to lots", "Copies models into each community's Forma project, then makes the lot plan and plot plan when a home sells."],
            ["sync", "Stays in sync with Forma", "A drawing saved in AutoCAD or a price changed in a takeoff comes back on its own. Whatever it touches is flagged."],
          ] as const).map(([icon, title, text]) => (
            <div key={title}>
              <Icon name={icon} size={32} />
              <h3 className="mt-2.5 text-xl font-semibold tracking-tight">{title}</h3>
              <p className="mt-1 text-[15px] text-[#333333]">{text}</p>
            </div>
          ))}
        </div>
      </section>

      <div className="mt-16 grid gap-x-14 gap-y-14 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <section aria-labelledby="feed" className="min-w-0">
          <h2 id="feed" className={h2}>What changed</h2>
          <Feed items={activity} />
        </section>

        <div className="flex flex-col gap-11">
          {projects.length > 0 && (
            <section aria-labelledby="projects">
              <h2 id="projects" className={h2}>Active projects</h2>
              <ul>
                {projects.map((c) => <ProjectRow key={c.id} c={c} />)}
              </ul>
            </section>
          )}
          <section aria-labelledby="health">
            <h2 id="health" className={h2}>Library health</h2>
            <Health bands={bands} total={templates.length} />
          </section>
        </div>
      </div>
    </>
  );
}

const LEVEL = {
  red: { bar: "bg-alert", chip: "bg-alert text-paper" },
  yellow: { bar: "bg-caution", chip: "bg-caution text-ink" },
  green: { bar: "bg-ok", chip: "bg-ok-tint text-ink" },
} as const;
const dueDay = (iso: string) => new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });

/** What needs someone today: overdue and soon-due field items from Forma Build, then the review queue. */
function Today({ health, review, templates }: { health: CommunityHealth[]; review: Template[]; templates: Template[] }) {
  const names = new Map(templates.map((t) => [t.plan_code, t.plan_name]));
  const items = health.flatMap((h) => h.important.filter((x) => x.level === "red" || x.level === "yellow").map((x) => ({ ...x, h })))
    .sort((a, b) => (a.level === b.level ? 0 : a.level === "red" ? -1 : 1) || (a.days ?? 9999) - (b.days ?? 9999))
    .slice(0, 3);
  const dups = review.filter((t) => openIssues(t).some((f) => f.rule === "DUP-CANDIDATE")).length;
  const synced = health.map((h) => h.synced_at).filter((x): x is string => !!x).sort().at(-1);
  const row = "grid grid-cols-[6px_minmax(0,1fr)] gap-3 border-t border-[#d4d4d4] py-3";
  return (
    <aside aria-labelledby="today" className="self-start bg-trace p-6">
      <h2 id="today" className="text-2xl font-semibold tracking-tight">Needs you today</h2>
      <p className="mb-3.5 mt-1 text-sm text-graphite">
        Red is overdue, yellow is due within a week.
        {synced && <> Issues and RFIs read from Forma Build {shortDay(synced)} at {time(synced)}.</>}
      </p>
      <ul>
        {items.map((x, i) => {
          const lvl = LEVEL[x.level ?? "yellow"];
          const chip = x.days != null ? (x.days < 0 ? `Overdue ${dueDay(x.due!)}` : x.days === 0 ? "Due today" : `Due ${dueDay(x.due!)}`)
            : x.priority === "critical" ? "Critical" : "Open";
          const where = x.plan_code
            ? `Plan template ${[names.get(x.plan_code), x.plan_code].filter(Boolean).join(" ")}, from the field`
            : `${x.h.name}${x.lot ? `, lot ${x.lot}` : ""}, ${x.kind === "rfi" ? "RFI" : "issue"}`;
          const body = (
            <>
              <span className={lvl.bar} aria-hidden />
              <span className="min-w-0">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold">{x.title}</span>
                  <span className={`lettering whitespace-nowrap px-1.5 py-px text-xs font-semibold ${lvl.chip}`}>{chip}</span>
                </span>
                <span className="block text-sm text-graphite">{where}</span>
              </span>
            </>
          );
          return (
            <li key={i}>
              {x.url ? <a href={x.url} target="_blank" rel="noreferrer" className={`${row} hover:bg-paper/60`}>{body}</a>
                : <Link href={`/communities/${x.h.slug}`} className={`${row} hover:bg-paper/60`}>{body}</Link>}
            </li>
          );
        })}
        {review.length > 0 && (
          <li>
            <Link href="/plans/review" className={`${row} hover:bg-paper/60`}>
              <span className="bg-graphite" aria-hidden />
              <span className="min-w-0">
                <span className="flex items-baseline justify-between gap-2">
                  <span className="font-semibold">{review.length} plans waiting for review</span>
                  <span className="lettering border border-ink bg-paper px-1.5 py-px text-xs font-semibold">{review.length}</span>
                </span>
                <span className="block text-sm text-graphite">
                  {[dups && `${dups} possible ${dups === 1 ? "copy" : "copies"}`, review.length - dups && `${review.length - dups} with gaps`].filter(Boolean).join(", ")}
                </span>
              </span>
            </Link>
          </li>
        )}
        {!items.length && !review.length && <li className="border-t border-[#d4d4d4] py-3 text-graphite">Nothing needs you today.</li>}
      </ul>
    </aside>
  );
}

function ProjectRow({ c }: { c: Community }) {
  return (
    <li className="border-b border-[#e2e2e2] py-3.5">
      <p className="flex items-baseline justify-between gap-3">
        <Link href={`/communities/${c.slug}`} className={`text-xl font-semibold tracking-tight ${hover}`}>{c.name}</Link>
        <span className="text-sm text-graphite">{c.city}, {c.state}</span>
      </p>
      <p className="mb-2 mt-0.5 text-sm text-graphite">{c.models.length} models: {c.models.map((m) => m.plan_name).join(", ")}</p>
      <LotMeter c={c} />
    </li>
  );
}

function Health({ bands, total }: { bands: Record<"complete" | "gaps" | "incomplete", number>; total: number }) {
  const parts = [["complete", "Complete", "85 and up", "bg-ink"], ["gaps", "Gaps", "60 to 84", "bg-poche"], ["incomplete", "Incomplete", "under 60", "bg-alert"]] as const;
  return (
    <>
      <p className="mt-3.5">
        <span className="lettering text-[2.5rem] font-semibold leading-none">{bands.complete}</span>{" "}
        <span className="text-graphite">of {total} plans complete</span>
      </p>
      <div className="mt-2 flex h-2.5" role="img"
        aria-label={parts.map(([b, label]) => `${bands[b]} ${label.toLowerCase()}`).join(", ")}>
        {parts.map(([b, , , shade]) => bands[b] ? <span key={b} className={`${shade} border-r-2 border-paper last:border-r-0`} style={{ width: `${(bands[b] / Math.max(1, total)) * 100}%` }} /> : null)}
      </div>
      <ul className="mt-3 space-y-1.5">
        {parts.map(([b, label, range, shade]) => (
          <li key={b} className="flex items-center gap-2">
            <span className={`inline-block h-3 w-3 border border-ink ${shade}`} aria-hidden />
            <Link href={`/plans?health=${b}`} className={link}>{label}</Link>
            <span className="text-sm text-graphite">{range}</span>
            <span className="lettering ml-auto text-lg">{bands[b]}</span>
          </li>
        ))}
      </ul>
      <p className="mt-3 text-sm text-graphite">Scored out of 100 on drawings, drawing standard, metadata, renderings and cost.</p>
    </>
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
          <h3 className="text-base font-semibold text-graphite">{d}</h3>
          <ol>
            {runs(acts).map((run, i) => {
              const a = run[0];
              const folded = run.length > 1;
              const [icon, tint, label] = kindOf(a.kind);
              return (
                <li key={i} className="grid grid-cols-[2.25rem_minmax(0,1fr)_auto] items-start gap-3.5 border-b border-[#e2e2e2] py-3.5">
                  <span className={`grid h-9 w-9 place-items-center ${tint}`}>
                    <Icon name={icon} size={20} />
                    <span className="sr-only">{label}</span>
                  </span>
                  {folded ? (
                    <details className="min-w-0 pt-1">
                      <summary className="cursor-pointer font-semibold">{FOLD[a.kind](run.length)}</summary>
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
                      {a.href ? <Link href={a.href} className={`font-semibold ${hover}`}>{a.title}</Link> : <span className="font-semibold">{a.title}</span>}
                      {a.detail && <span className="block text-sm text-graphite">{a.detail}</span>}
                      {a.actor && <span className="block text-sm text-graphite">{a.actor}</span>}
                    </span>
                  )}
                  <span className="lettering whitespace-nowrap pt-0.5 text-[15px] text-graphite">
                    {folded ? `${time(run[run.length - 1].at)}–${time(a.at)}` : time(a.at)}
                  </span>
                </li>
              );
            })}
          </ol>
        </li>
      ))}
    </ol>
  );
}
