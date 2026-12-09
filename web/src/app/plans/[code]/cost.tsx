import type { Cost } from "@/lib/library";

const CATS: [string, string][] = [["structure", "Structure"], ["envelope", "Envelope"], ["openings", "Windows and doors"],
  ["interiors", "Interiors"], ["systems", "Systems"]];
const k = (n: number) => `$${Math.round(n / 1000).toLocaleString("en-US")}k`;

/** Construction cost by category, one column per facade (no tabs), plus what the options add. */
export function CostBreakdown({ cost, sf, options, styles }: {
  cost: Cost; sf: number; options: { code: string; label: string }[]; styles: Record<string, string>;
}) {
  const facades = cost.facades;
  const cell = (label: string, cat: string) => {
    const ls = cost.lines.filter((l) => !l.option && (l.facade === "" || l.facade === label) && l.category === cat);
    return { low: ls.reduce((s, l) => s + l.qty * l.low, 0), high: ls.reduce((s, l) => s + l.qty * l.high, 0) };
  };
  const rows = CATS.map(([id, name]) => ({ id, name, cells: facades.map((f) => cell(f.label, id)) }));
  const max = Math.max(1, ...rows.flatMap((r) => r.cells.map((c) => c.high)));
  return (
    <div className="mt-4 overflow-x-auto">
      <table className="w-full min-w-[36rem] text-left">
        <caption className="sr-only">Cost to build by category and facade</caption>
        <thead>
          <tr className="border-b border-ink align-bottom">
            <th scope="col" className="w-40 py-2 font-normal text-graphite">Category</th>
            {facades.map((f) => (
              <th key={f.label} scope="col" className="py-2 pl-4 text-right font-normal">
                <span className="lettering block text-sm text-graphite">Facade {f.label}</span>
                <span className="lettering block font-semibold">{styles[f.label] ?? ""}</span>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-poche/60">
              <th scope="row" className="py-2 font-normal">{r.name}</th>
              {r.cells.map((c, i) => (
                <td key={i} className="py-2 pl-4 text-right">
                  <span className="lettering text-lg">{k(c.low)}–{k(c.high)}</span>
                  <span className="relative ml-auto mt-1 block h-1.5 w-full max-w-40" aria-hidden>
                    <span className="absolute inset-y-0 bg-ink" style={{ left: 0, width: `${(c.low / max) * 100}%` }} />
                    <span className="absolute inset-y-0 bg-poche" style={{ left: `${(c.low / max) * 100}%`, width: `${((c.high - c.low) / max) * 100}%` }} />
                  </span>
                </td>
              ))}
            </tr>
          ))}
          <tr className="border-b border-ink">
            <th scope="row" className="lettering py-3 text-lg font-semibold">Total</th>
            {facades.map((f) => (
              <td key={f.label} className="py-3 pl-4 text-right">
                <span className="lettering block text-2xl font-semibold">{k(f.low)}–{k(f.high)}</span>
                <span className="block text-sm text-graphite">${Math.round(f.low / sf)}–${Math.round(f.high / sf)} per sf</span>
              </td>
            ))}
          </tr>
        </tbody>
      </table>
      {cost.options.length > 0 && (
        <>
          <h3 className="lettering mt-6 text-lg font-semibold">Options, any facade</h3>
          <ul className="mt-1">
            {cost.options.map((o) => (
              <li key={o.code} className="flex justify-between gap-4 border-b border-poche/60 py-2">
                <span>{options.find((x) => x.code === o.code)?.label ?? o.code}</span>
                <span className="lettering text-lg">+${o.low.toLocaleString("en-US")}–${o.high.toLocaleString("en-US")}</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
