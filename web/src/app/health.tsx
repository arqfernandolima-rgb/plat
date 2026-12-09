// Community health: homesites sold by stage, what the field reports from Forma Build (issues, RFIs, problems in a plan
// template) and drawings that are out of date. The community page shows it wide; /cards/community/<slug> shows it as
// a card for Forma Insights. Attention levels: red = overdue or critical, yellow = due within a week, high priority or a
// problem in a plan template, green = on track (getCommunityHealth sets them).
import { type Attention, type CommunityHealth, DUE_SOON_DAYS, LOT_STATUSES, lotStatusLabel, shortDay } from "@/lib/library";
import { LOT_SHADES } from "./ui";

type Item = CommunityHealth["important"][number];

/** Chip and row-bar colors per level; red and yellow are solid so they stand out, green stays quiet. */
const CHIP: Record<Attention, string> = {
  red: "bg-alert text-paper font-semibold",
  yellow: "bg-caution text-ink font-semibold",
  green: "bg-ok-tint text-ok",
};
const BAR: Record<Attention, string> = { red: "border-l-alert", yellow: "border-l-caution", green: "border-l-ok" };
const OVERALL: Record<Attention, string> = { red: "Action needed", yellow: "Watch", green: "On track" };

function Chip({ level, children }: { level: Attention; children: React.ReactNode }) {
  return <span className={`inline-block whitespace-nowrap px-1.5 py-px text-xs leading-tight ${CHIP[level]}`}>{children}</span>;
}

/** What the item's chip says: its due date in words, else why it is flagged. */
function chipText(x: Item): string | null {
  const d = x.days;
  if (x.due && d != null) {
    if (d < 0) return `Overdue ${shortDay(x.due)}`;
    if (d === 0) return "Due today";
    if (d === 1) return "Due tomorrow";
    return `Due ${shortDay(x.due)}`;
  }
  if (x.priority === "critical" || x.priority === "high") return `${x.priority[0].toUpperCase()}${x.priority.slice(1)} priority`;
  return x.plan_code ? "Plan template" : null;
}

/** The community's overall level: red with anything overdue or critical, yellow with anything to watch or a plan
 * problem, else green. */
export function overallLevel(h: CommunityHealth): Attention {
  const levels = h.important.map((x) => x.level ?? "green");
  if (h.issues_overdue + h.rfis_overdue > 0 || levels.includes("red")) return "red";
  if (levels.includes("yellow") || h.template_issues + h.models_behind + h.lot_plans_behind > 0) return "yellow";
  return "green";
}

export function OverallChip({ h }: { h: CommunityHealth }) {
  const level = overallLevel(h);
  return <Chip level={level}>{OVERALL[level]}</Chip>;
}

const when = (iso: string) => new Date(iso).toLocaleString("en-US", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago", timeZoneName: "short",
});

function Count({ n, label, note, level }: { n: number; label: string; note: string; level: Attention }) {
  return (
    <div className="min-w-0">
      <p className="condensed text-3xl font-semibold leading-none">{n}</p>
      <p className="mt-1 text-sm leading-tight">{label}</p>
      <p className="mt-0.5"><Chip level={level}>{note}</Chip></p>
    </div>
  );
}

export function HealthPanel({ h, compact = false, plat }: { h: CommunityHealth; compact?: boolean; plat?: string }) {
  const planned = Math.max(h.lots_planned ?? 0, h.sold);
  const stale = h.models_behind + h.lot_plans_behind;
  return (
    <div className={compact ? "grid h-full grid-rows-[1fr_auto] gap-3 sm:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] sm:gap-x-6"
      : "grid gap-6 lg:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]"}>
      <div className="flex flex-col gap-4">
        <div>
          <p>
            <span className="condensed text-3xl font-semibold">{h.sold}</span>
            <span className="text-graphite"> of {planned} homesites sold</span>
          </p>
          <div className="mt-1.5 flex h-3 border border-ink bg-paper" role="img"
            aria-label={LOT_STATUSES.filter((s) => h.by_status[s]).map((s) => `${h.by_status[s]} ${lotStatusLabel[s].toLowerCase()}`).join(", ")}>
            {LOT_STATUSES.map((s) => h.by_status[s]
              ? <span key={s} className={`${LOT_SHADES[s]} border-r border-ink/30`} style={{ width: `${(h.by_status[s] / Math.max(planned, 1)) * 100}%` }} />
              : null)}
          </div>
          <ul className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-graphite" aria-hidden>
            {LOT_STATUSES.filter((s) => h.by_status[s]).map((s) => (
              <li key={s} className="flex items-center gap-1">
                <span className={`inline-block h-2.5 w-2.5 border border-ink ${LOT_SHADES[s]}`} />{lotStatusLabel[s]} {h.by_status[s]}
              </li>
            ))}
          </ul>
        </div>
        <div className="grid grid-cols-3 gap-3 border-t border-poche pt-3">
          <Count n={h.issues_open} label="Open issues" note={h.issues_overdue ? `${h.issues_overdue} overdue` : "None overdue"}
            level={h.issues_overdue ? "red" : "green"} />
          <Count n={h.rfis_open} label="Open RFIs" note={h.rfis_overdue ? `${h.rfis_overdue} overdue` : "None overdue"}
            level={h.rfis_overdue ? "red" : "green"} />
          <Count n={h.template_issues + stale} label="Plan problems"
            note={[h.template_issues ? `${h.template_issues} from the field` : "", stale ? `${stale} drawing${stale === 1 ? "" : "s"} out of date` : ""]
              .filter(Boolean).join(", ") || "None"} level={h.template_issues + stale > 0 ? "yellow" : "green"} />
        </div>
      </div>
      {/* the compact card leaves the list to Forma's own Issues and RFIs cards unless it is given the width */}
      <div className={compact ? "hidden min-h-0 overflow-hidden sm:block" : ""}>
        <p className="flex items-baseline justify-between gap-3 text-sm text-graphite">
          {h.important.length ? "Needs attention" : "Nothing open in Forma Build"}
          {!compact && <OverallChip h={h} />}
        </p>
        {h.important.length > 0 && (
          <ul className="mt-1">
            {h.important.slice(0, compact ? 4 : 5).map((x, i) => (
              <li key={`${x.kind}-${x.number}-${i}`}
                className={`flex items-baseline gap-2 border-b border-l-4 border-b-poche/60 py-1.5 pl-2 text-sm last:border-b-0 ${BAR[x.level ?? "green"]}`}>
                <span className="w-16 shrink-0 text-xs text-graphite">{x.kind === "rfi" ? "RFI" : "Issue"}{x.number ? ` #${x.number}` : ""}</span>
                <span className="min-w-0 flex-1">
                  {x.url ? <a href={x.url} target="_blank" rel="noreferrer" className="underline decoration-npblue decoration-2 underline-offset-2 hover:decoration-ink">{x.title}</a> : x.title}
                  <span className="block text-xs text-graphite">
                    {[x.lot ? `Lot ${x.lot}` : null, x.plan_code ? `plan template ${x.plan_code}` : null, x.status === "draft" ? "draft" : null,
                      x.priority === "high" || x.priority === "critical" ? `${x.priority} priority` : null]
                      .filter(Boolean).join(", ")}
                  </span>
                </span>
                {chipText(x) && <span className="shrink-0"><Chip level={x.level ?? "green"}>{chipText(x)}</Chip></span>}
              </li>
            ))}
          </ul>
        )}
      </div>
      {!compact && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-graphite lg:col-span-2">
          <span className="flex items-center gap-1.5"><Chip level="red">Red</Chip> overdue or critical</span>
          <span className="flex items-center gap-1.5"><Chip level="yellow">Yellow</Chip> due within {DUE_SOON_DAYS} days, high priority or a problem in a plan template</span>
          <span className="flex items-center gap-1.5"><Chip level="green">Green</Chip> on track</span>
        </p>
      )}
      {compact && (
        <p className="border-t border-poche pt-2 text-xs text-graphite sm:col-span-2">
          {h.synced_at ? `Forma Build as of ${when(h.synced_at)}. ` : "Not read from Forma Build yet. "}
          {plat && <a href={plat} target="_blank" rel="noreferrer" className="underline decoration-npblue decoration-2 underline-offset-2">Open in Plat</a>}
        </p>
      )}
    </div>
  );
}

export const syncedLabel = (h: CommunityHealth) => (h.synced_at ? `Read from Forma Build ${when(h.synced_at)}` : "Not read from Forma Build yet");
