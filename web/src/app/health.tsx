// Community health: homesites sold by stage, what the field reports from Forma Build (issues, RFIs, problems in a plan
// template) and drawings that are out of date. The community page shows it wide; /cards/community/<slug> shows it as
// a card for Forma Insights.
import { type CommunityHealth, LOT_STATUSES, lotStatusLabel, shortDay } from "@/lib/library";
import { LOT_SHADES } from "./ui";

const when = (iso: string) => new Date(iso).toLocaleString("en-US", {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit", timeZone: "America/Chicago", timeZoneName: "short",
});

function Count({ n, label, note, alert }: { n: number; label: string; note?: string | null; alert?: boolean }) {
  return (
    <div className="min-w-0">
      <p className="condensed text-3xl font-semibold leading-none">{n}</p>
      <p className="mt-1 text-sm leading-tight">{label}</p>
      {note && <p className={`text-xs leading-tight ${alert ? "font-semibold text-ink" : "text-graphite"}`}>{note}</p>}
    </div>
  );
}

export function HealthPanel({ h, compact = false, plat }: { h: CommunityHealth; compact?: boolean; plat?: string }) {
  const planned = Math.max(h.lots_planned ?? 0, h.sold);
  const stale = h.models_behind + h.lot_plans_behind;
  return (
    <div className={compact ? "grid h-full grid-rows-[auto_1fr_auto] gap-3 sm:grid-cols-[minmax(0,5fr)_minmax(0,7fr)] sm:grid-rows-[1fr_auto] sm:gap-x-6"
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
          <Count n={h.issues_open} label="Open issues" note={h.issues_overdue ? `${h.issues_overdue} overdue` : "None overdue"} alert={h.issues_overdue > 0} />
          <Count n={h.rfis_open} label="Open RFIs" note={h.rfis_overdue ? `${h.rfis_overdue} overdue` : "None overdue"} alert={h.rfis_overdue > 0} />
          <Count n={h.template_issues + stale} label="Plan problems"
            note={[h.template_issues ? `${h.template_issues} from the field` : "", stale ? `${stale} drawing${stale === 1 ? "" : "s"} out of date` : ""]
              .filter(Boolean).join(", ") || "None"} alert={h.template_issues + stale > 0} />
        </div>
      </div>
      <div className={compact ? "min-h-0 overflow-hidden" : ""}>
        <p className="text-sm text-graphite">{h.important.length ? "Needs attention" : "Nothing open in Forma Build"}</p>
        {h.important.length > 0 && (
          <ul className="mt-1">
            {h.important.slice(0, compact ? 4 : 5).map((x, i) => (
              <li key={`${x.kind}-${x.number}-${i}`} className="flex items-baseline gap-2 border-b border-poche/60 py-1.5 text-sm last:border-b-0">
                <span className="w-16 shrink-0 text-xs text-graphite">{x.kind === "rfi" ? "RFI" : "Issue"}{x.number ? ` #${x.number}` : ""}</span>
                <span className="min-w-0 flex-1">
                  {x.url ? <a href={x.url} target="_blank" rel="noreferrer" className="underline decoration-npblue decoration-2 underline-offset-2 hover:decoration-ink">{x.title}</a> : x.title}
                  <span className="block text-xs text-graphite">
                    {[x.lot ? `Lot ${x.lot}` : null, x.plan_code ? `plan template ${x.plan_code}` : null, x.status === "draft" ? "draft" : null,
                      x.priority === "high" || x.priority === "critical" ? `${x.priority} priority` : null]
                      .filter(Boolean).join(", ")}
                  </span>
                </span>
                {x.due && <span className={`shrink-0 text-xs ${x.overdue ? "bg-ink px-1 text-paper" : "text-graphite"}`}>{x.overdue ? "Overdue " : "Due "}{shortDay(x.due)}</span>}
              </li>
            ))}
          </ul>
        )}
      </div>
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
