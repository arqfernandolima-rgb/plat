"use client";

import { useState } from "react";
import type { Cost } from "@/lib/library";

const CATS: [string, string][] = [["structure", "Structure"], ["envelope", "Envelope"], ["openings", "Windows and doors"],
  ["interiors", "Interiors"], ["systems", "Systems"]];
const k = (n: number) => `$${Math.round(n / 1000).toLocaleString("en-US")}k`;

/** Construction cost per facade: total range, a bar per category (low to high), and what the options add. */
export function CostBreakdown({ cost, sf, options }: { cost: Cost; sf: number; options: { code: string; label: string }[] }) {
  const [label, setLabel] = useState(cost.facades[0]?.label ?? "");
  const lines = cost.lines.filter((l) => !l.option && (l.facade === "" || l.facade === label));
  const cats = CATS.map(([id, name]) => {
    const ls = lines.filter((l) => l.category === id);
    return { id, name, low: ls.reduce((s, l) => s + l.qty * l.low, 0), high: ls.reduce((s, l) => s + l.qty * l.high, 0) };
  });
  const total = cost.facades.find((f) => f.label === label) ?? cost.facades[0];
  const max = Math.max(...cats.map((c) => c.high));
  return (
    <div>
      <div role="tablist" aria-label="Facade" className="mt-4 flex gap-1">
        {cost.facades.map((f) => (
          <button key={f.label} role="tab" aria-selected={f.label === label} onClick={() => setLabel(f.label)}
            className={`border px-3 py-1.5 text-left ${f.label === label ? "border-ink bg-trace" : "border-poche text-graphite hover:border-ink"}`}>
            <span className="condensed block text-sm">Facade {f.label}</span>
            <span className="condensed block text-lg font-semibold text-ink">{k(f.low)}–{k(f.high)}</span>
          </button>
        ))}
      </div>
      {total && (
        <p className="mt-4 text-lg">
          <span className="condensed text-3xl font-semibold">{k(total.low)}–{k(total.high)}</span>{" "}
          <span className="text-graphite">
            ${Math.round(total.low / sf)}–${Math.round(total.high / sf)} per heated sf, facade {label}
          </span>
        </p>
      )}
      <table className="mt-4 w-full text-left">
        <caption className="sr-only">Cost by category for facade {label}</caption>
        <tbody>
          {cats.map((c) => (
            <tr key={c.id} className="border-b border-poche/60">
              <th scope="row" className="w-44 py-2 font-normal">{c.name}</th>
              <td className="py-2 pr-4">
                <span className="relative block h-3" aria-hidden>
                  <span className="absolute inset-y-0 bg-ink" style={{ left: 0, width: `${(c.low / max) * 100}%` }} />
                  <span className="absolute inset-y-0 bg-poche" style={{ left: `${(c.low / max) * 100}%`, width: `${((c.high - c.low) / max) * 100}%` }} />
                </span>
              </td>
              <td className="condensed w-32 py-2 text-right text-lg">{k(c.low)}–{k(c.high)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {cost.options.length > 0 && (
        <ul className="mt-4">
          {cost.options.map((o) => (
            <li key={o.code} className="flex justify-between gap-4 border-b border-poche/60 py-2">
              <span>{options.find((x) => x.code === o.code)?.label ?? o.code}</span>
              <span className="condensed text-lg">+${o.low.toLocaleString("en-US")}–${o.high.toLocaleString("en-US")}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
