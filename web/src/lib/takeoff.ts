// A plan's quantity takeoff as an Excel workbook: a Summary sheet with the cost to build per facade and per option,
// and the Takeoff sheet with one row per item, facade and option. Totals are formulas (quantity x unit cost, SUMIFS
// per facade), stored with their values. Published into the plan's Takeoff folder in the plan library project.
import "server-only";
import type { Template } from "@/lib/library";
import { type Cell, type Sheet, xlsx } from "@/lib/xlsx";

export const takeoffName = (t: Pick<Template, "plan_code" | "plan_name">) =>
  `${t.plan_code}_${t.plan_name.replace(/\s+/g, "")}_takeoff.xlsx`;

export function takeoffWorkbook(t: Template): Buffer | null {
  const cost = t.cost;
  if (!cost?.lines.length) return null;
  const first = 5; // first line row on the Takeoff sheet (1-based)
  const lines = cost.lines.map((l, i) => {
    const r = first + i;
    const low = Math.round(l.qty * l.low * 100) / 100, high = Math.round(l.qty * l.high * 100) / 100;
    return {
      l, low, high, row: [
        l.item, l.description, l.category, l.facade || "All", l.option || "Base",
        { v: Number(l.qty), s: 3 }, l.unit, { v: Number(l.low), s: 3 }, { v: Number(l.high), s: 3 },
        { v: low, f: `F${r}*H${r}`, s: 4 }, { v: high, f: `F${r}*I${r}`, s: 4 },
      ] as Cell[],
    };
  });
  const last = first + lines.length - 1;
  const intro = `Quantities measured from the drawings, priced with ${cost.unit_costs} unit costs (${cost.basis}). `
    + "Direct construction cost; land, overhead and margin are not included.";
  const takeoff: Sheet = {
    name: "Takeoff", freezeRow: 4, filterRow: 4, widths: [16, 34, 14, 9, 18, 12, 8, 14, 14, 14, 14],
    rows: [
      [{ v: `${t.plan_name} ${t.plan_code}, quantity takeoff`, s: 2 }],
      [{ v: intro, s: 6 }],
      [],
      ["Item", "Description", "Category", "Facade", "Option", "Quantity", "Unit", "Unit cost low", "Unit cost high", "Total low", "Total high"]
        .map((v) => ({ v, s: 1 })),
      ...lines.map((x) => x.row),
    ],
  };

  // Summary: base plus each facade, then each option on top; formulas over the Takeoff sheet.
  const sum = (colTotal: string, criteria: [string, string][]) =>
    `SUMIFS(Takeoff!${colTotal}${first}:${colTotal}${last},${criteria.map(([c, v]) => `Takeoff!${c}${first}:${c}${last},"${v}"`).join(",")})`;
  const total = (pick: (l: (typeof lines)[number]["l"]) => boolean, k: "low" | "high") =>
    Math.round(lines.filter((x) => pick(x.l)).reduce((s, x) => s + x[k], 0));
  const style = new Map(t.facades.map((f) => [f.label, f.style]));
  const label = new Map(t.options.map((o) => [o.code, o.label]));
  const facadeRows: Cell[][] = cost.facades.map((f) => {
    const pick = (l: (typeof lines)[number]["l"]) => !l.option && (!l.facade || l.facade === f.label);
    return [`Facade ${f.label}`, style.get(f.label) ?? "",
      { v: total(pick, "low"), f: `${sum("J", [["E", "Base"], ["D", "All"]])}+${sum("J", [["E", "Base"], ["D", f.label]])}`, s: 5 },
      { v: total(pick, "high"), f: `${sum("K", [["E", "Base"], ["D", "All"]])}+${sum("K", [["E", "Base"], ["D", f.label]])}`, s: 5 },
      { v: Math.round(total(pick, "low") / t.heated_sf), f: `ROUND(C{r}/${t.heated_sf},0)`, s: 4 },
    ];
  });
  const optionRows: Cell[][] = cost.options.map((o) => {
    const pick = (l: (typeof lines)[number]["l"]) => l.option === o.code;
    return [label.get(o.code) ?? o.code, o.code,
      { v: total(pick, "low"), f: sum("J", [["E", o.code]]), s: 4 }, { v: total(pick, "high"), f: sum("K", [["E", o.code]]), s: 4 }];
  });
  const head = 4;
  const summary: Sheet = {
    name: "Summary", widths: [26, 22, 16, 16, 14],
    rows: [
      [{ v: `${t.plan_name} ${t.plan_code}, cost to build`, s: 2 }],
      [{ v: `${[t.collection, `${t.division.name} division`].filter(Boolean).join(", ")}. ${Number(t.heated_sf).toLocaleString("en-US")} sf heated, revision ${t.revision}.`, s: 6 }],
      [{ v: intro, s: 6 }],
      ["Base house and facade", "Style", "Low", "High", "Low per sf"].map((v) => ({ v, s: 1 })),
      ...facadeRows.map((r, i) => r.map((c) => (c && typeof c === "object" && c.f?.includes("{r}") ? { ...c, f: c.f.replace("{r}", String(head + 1 + i)) } : c))),
      [],
      ...(optionRows.length ? [["Option, added on top", "Code", "Low", "High"].map((v) => ({ v, s: 1 })), ...optionRows] : []),
    ],
  };
  return xlsx([summary, takeoff]);
}
