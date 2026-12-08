import { getTemplate } from "@/lib/library";

/** The plan's quantity takeoff with unit costs, one row per item, facade and option, as CSV. */
export async function GET(_req: Request, { params }: RouteContext<"/plans/[code]/takeoff.csv">) {
  const { code } = await params;
  const t = await getTemplate(code);
  if (!t?.cost?.lines.length) return new Response("No takeoff for this plan yet.", { status: 404 });
  const esc = (v: unknown) => (/[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
  const head = ["Item", "Description", "Category", "Facade", "Option", "Quantity", "Unit", "Unit cost low", "Unit cost high", "Total low", "Total high"];
  const rows = t.cost.lines.map((l) => [l.item, l.description, l.category, l.facade || "All", l.option || "Base", l.qty, l.unit,
    l.low, l.high, Math.round(l.qty * l.low), Math.round(l.qty * l.high)]);
  const note = [[`# ${t.plan_name} ${t.plan_code}, ${t.division.name}. Quantities from the drawings; unit costs ${t.cost.unit_costs} (${t.cost.basis}).`]];
  const csv = [...note, head, ...rows].map((r) => r.map(esc).join(",")).join("\n") + "\n";
  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${t.plan_code}_${t.plan_name.replace(/\s+/g, "")}_takeoff.csv"`,
    },
  });
}
