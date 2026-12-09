// Small presentational pieces shared by the pages (server components).
import Link from "next/link";
import type { Community, Health, Template } from "@/lib/library";
import { LOT_STATUSES, lotStatusLabel, needsReview } from "@/lib/library";

export const link = "underline decoration-npblue decoration-2 underline-offset-4 hover:decoration-ink";

const BAND: Record<Health["band"], string> = { complete: "Complete", gaps: "Gaps", incomplete: "Incomplete" };

/** Completeness as a drafting-style scale bar: ink fill to the score, a tick at 85 (complete). */
export function Score({ health, size = "md" }: { health?: Health | null; size?: "sm" | "md" }) {
  if (!health) return <span className="text-sm text-graphite">Not audited</span>;
  const w = size === "sm" ? "w-16" : "w-28";
  return (
    <span className="inline-flex flex-wrap items-center gap-x-2" title={`Completeness ${health.score} of 100`}>
      <span className={`relative h-2 ${w} border border-ink bg-paper`} aria-hidden>
        <span className="absolute inset-y-0 left-0 bg-ink" style={{ width: `${health.score}%` }} />
        <span className="absolute -inset-y-1 w-px bg-graphite" style={{ left: "85%" }} />
      </span>
      <span className={`lettering font-semibold ${size === "sm" ? "text-base" : "text-lg"}`}>{health.score}</span>
      {size === "md" && <span className="text-sm text-graphite">{BAND[health.band]}</span>}
    </span>
  );
}

export function ReviewTag({ t }: { t: Template }) {
  if (!needsReview(t)) return null;
  return <span className="bg-npblue px-1.5 py-0.5 text-sm text-ink">Needs review</span>;
}

export function SectionTitle({ id, children, aside }: { id: string; children: React.ReactNode; aside?: React.ReactNode }) {
  return (
    <h2 id={id} className="lettering flex items-baseline justify-between gap-4 border-b border-ink pb-2 text-2xl font-semibold">
      <span>{children}</span>
      {aside && <span className="text-base font-normal text-graphite">{aside}</span>}
    </h2>
  );
}

export function PlanLink({ code, name }: { code: string; name: string }) {
  return <Link href={`/plans/${code}`} className={link}>{name} {code}</Link>;
}

export const LOT_SHADES: Record<string, string> = {
  sold: "bg-trace", plans_generated: "bg-npblue", permitted: "bg-poche", started: "bg-graphite", closed: "bg-ink",
};

/** Homesites sold out of those planned: a stacked bar by status over the whole community, the rest left blank. */
export function LotMeter({ c }: { c: Community }) {
  const sold = c.lots.length;
  const planned = Math.max(c.lots_planned ?? 0, sold);
  if (!planned) return <p className="text-sm text-graphite">No homesites sold yet.</p>;
  return (
    <div>
      <p className="text-sm">
        <span className="lettering text-2xl font-semibold">{sold}</span>
        <span className="text-graphite"> of {planned} homesites sold</span>
      </p>
      <div className="mt-1 flex h-3 border border-ink bg-paper" role="img"
        aria-label={`${sold} of ${planned} homesites sold: ${LOT_STATUSES.map((s) => [s, c.lots.filter((l) => l.status === s).length] as const)
          .filter(([, n]) => n).map(([s, n]) => `${n} ${lotStatusLabel[s].toLowerCase()}`).join(", ")}`}>
        {LOT_STATUSES.map((s) => {
          const n = c.lots.filter((l) => l.status === s).length;
          return n ? <span key={s} className={`${LOT_SHADES[s]} border-r border-ink/30`} style={{ width: `${(n / planned) * 100}%` }} /> : null;
        })}
      </div>
      <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-graphite" aria-hidden>
        {LOT_STATUSES.map((s) => {
          const n = c.lots.filter((l) => l.status === s).length;
          return n ? (
            <li key={s} className="flex items-center gap-1">
              <span className={`inline-block h-2.5 w-2.5 border border-ink ${LOT_SHADES[s]}`} />{lotStatusLabel[s]} {n}
            </li>
          ) : null;
        })}
      </ul>
    </div>
  );
}

/** Lots by status as one stacked bar, light (sold) to dark (closed), with a legend. */
export function LotBar({ c }: { c: Community }) {
  const total = c.lots.length;
  if (!total) return null;
  return (
    <div>
      <div className="flex h-3 border border-ink" aria-hidden>
        {LOT_STATUSES.map((s) => {
          const n = c.lots.filter((l) => l.status === s).length;
          return n ? <span key={s} className={LOT_SHADES[s]} style={{ width: `${(n / total) * 100}%` }} /> : null;
        })}
      </div>
      <ul className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm">
        {LOT_STATUSES.map((s) => {
          const n = c.lots.filter((l) => l.status === s).length;
          return n ? (
            <li key={s} className="flex items-center gap-1.5">
              <span className={`inline-block h-3 w-3 border border-ink ${LOT_SHADES[s]}`} aria-hidden />
              {lotStatusLabel[s]} {n}
            </li>
          ) : null;
        })}
      </ul>
    </div>
  );
}

