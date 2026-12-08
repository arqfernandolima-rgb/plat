"use client";

import Image from "next/image";
import { useState } from "react";
import type { Facade, Picture } from "@/lib/library";

/** Facades as sheet tabs (A2.1, A2.2, ...) over the elevation, with that facade's material keynotes. */
export function FacadeViewer({ facades, elevations, planName }: {
  facades: Facade[]; elevations: Record<string, Picture>; planName: string;
}) {
  const [active, setActive] = useState(0);
  if (!facades.length) return <p className="text-graphite">No facades yet.</p>;
  const f = facades[active];
  const pic = elevations[f.label];
  return (
    <section aria-label="Facades">
      <div role="tablist" aria-label="Facade" className="flex overflow-x-auto border-b border-ink">
        {facades.map((x, i) => (
          <button
            key={x.label}
            role="tab"
            id={`tab-${x.label}`}
            aria-selected={i === active}
            aria-controls="facade-panel"
            onClick={() => setActive(i)}
            className={`-mb-px shrink-0 border border-b-0 px-4 py-2 text-left ${
              i === active ? "border-ink bg-paper" : "border-transparent text-graphite hover:bg-trace"}`}
          >
            <span className="condensed block text-sm">A2.{i + 1}</span>
            <span className="condensed block text-xl font-semibold">Facade {x.label}</span>
            <span className={`block text-sm ${i === active ? "underline decoration-npblue decoration-4 underline-offset-4" : ""}`}>
              {x.style}
            </span>
          </button>
        ))}
      </div>
      <div id="facade-panel" role="tabpanel" aria-labelledby={`tab-${f.label}`}>
        <div className="border-x border-b border-ink bg-paper p-4 sm:p-8">
          {pic ? (
            <Image key={pic.src} src={pic.src} width={pic.w} height={pic.h} priority={active === 0}
              alt={`${planName} front elevation, facade ${f.label}`} className="h-auto w-full" />
          ) : (
            <p className="py-24 text-center text-graphite">No elevation drawing for facade {f.label} yet.</p>
          )}
        </div>
        {f.description && <p className="mt-4 max-w-2xl text-lg">{f.description}.</p>}
        <h3 className="condensed mt-6 text-lg font-semibold">Materials</h3>
        <ul className="mt-2 grid gap-x-8 sm:grid-cols-2">
          {f.materials.map((m) => (
            <li key={m.code} className="flex items-center gap-3 border-b border-poche/60 py-2">
              <span className="condensed w-20 shrink-0 rounded-full border border-ink px-2 text-center">{m.code}</span>
              <span>{m.description}</span>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
