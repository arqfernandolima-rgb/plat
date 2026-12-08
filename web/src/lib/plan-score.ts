// What a new plan is scored on and where it goes: shared by the intake (server) and the add-a-plan page (browser),
// so editing the metadata on the page updates the score the same way the server will record it.

export type Check = { code: string; area: "drawings" | "standard" | "metadata" | "renderings" | "cost"; label: string;
  points: number; earned: number; detail: string | null };
export type Similar = { code: string; name: string; division: string; score: number;
  parts: { footprint: number; area: number; program: number; rooms: number; plan: number; materials: number } };
export type Meta = {
  plan_code: string; plan_name: string; division: string; collection: string; archetype: string; product_type: string;
  stories: number; beds: number; baths_full: number; garage_bays: number | null; heated_sf: number;
  min_lot_width_ft: number | null; source: string; swings: string[]; optionLayersRecorded: boolean;
};

export const DUP_THRESHOLD = 0.92;
const ROUTED_AREAS = new Set(["drawings", "standard", "metadata"]);   // renderings and the takeoff come after intake

export const check = (code: string, area: Check["area"], label: string, points: number, share: number, detail: string | null): Check => {
  const s = Math.max(0, Math.min(1, share));
  return { code, area, label, points, earned: Math.round(points * s * 10) / 10, detail: s < 1 ? detail : null };
};

/** The metadata checks, from the fields on the form. */
export function metaChecks(m: Meta): Check[] {
  const attrs: Record<string, unknown> = {
    "Plan Code": m.plan_code, "Plan Name": m.plan_name, Division: m.division, Collection: m.collection,
    Archetype: m.archetype, "Product Type": m.product_type, Stories: m.stories, Beds: m.beds, Baths: m.baths_full,
    Garage: m.garage_bays, "Heated SF": m.heated_sf, "Min Lot Width": m.min_lot_width_ft,
  };
  const empty = Object.entries(attrs).filter(([, v]) => v === null || v === undefined || v === "" || v === 0).map(([k]) => k);
  return [
    check("META-ATTRS", "metadata", "Forma attributes complete", 10, 1 - empty.length / 12, `Empty: ${empty.join(", ")}`),
    check("META-SOURCE", "metadata", "Source or public reference", 5, m.source.trim() ? 1 : 0, "No source recorded"),
    check("META-OPTIONS", "metadata", "Swings and options documented", 5,
      0.5 * (m.swings.length ? 1 : 0) + 0.5 * (m.optionLayersRecorded ? 1 : 0),
      !m.optionLayersRecorded ? "Option layers without an option record" : "No swings recorded"),
  ];
}

export const total = (checks: Check[]) => Math.round(checks.reduce((s, c) => s + c.earned, 0));
export const band = (score: number) => (score >= 85 ? "complete" : score >= 60 ? "gaps" : "incomplete");

export type Finding = { rule: string; severity: "warn" | "fail"; message: string; details: Record<string, unknown> };

/** Library or Needs review: a possible duplicate, or a drawing that falls short of the standard or the metadata. */
export function route(checks: Check[], similar: Similar[]): { to: "library" | "review"; reasons: string[]; findings: Finding[] } {
  const findings: Finding[] = [];
  for (const s of similar.filter((x) => x.parts.plan >= DUP_THRESHOLD)) {
    findings.push({
      rule: "DUP-CANDIDATE", severity: "warn",
      message: `Possible duplicate of ${s.name} ${s.code} (${s.division}): floor plan ${Math.round(s.parts.plan * 100)}% the same, `
        + `materials ${Math.round(s.parts.materials * 100)}%`,
      details: { other_code: s.code, other_name: s.name, other_division: s.division, score: s.score, parts: s.parts },
    });
  }
  const missing = checks.filter((c) => ROUTED_AREAS.has(c.area) && c.earned < c.points)
    .sort((a, b) => (a.earned - a.points) - (b.earned - b.points));
  if (missing.length) {
    const routed = checks.filter((c) => ROUTED_AREAS.has(c.area));
    const share = routed.reduce((s, c) => s + c.earned, 0) / routed.reduce((s, c) => s + c.points, 0);
    const score = total(checks);
    findings.push({
      rule: share < 0.6 ? "INCOMPLETE" : "GAPS", severity: share < 0.6 ? "fail" : "warn",
      message: `Completeness ${score} of 100: ${missing.slice(0, 3).map((c) => c.detail ?? c.label).join("; ")}`,
      details: { score, missing: missing.map((c) => c.code) },
    });
  }
  const reasons = findings.map((f) => f.message);
  return { to: findings.length ? "review" : "library", reasons, findings };
}
