"use client";

import Image from "next/image";
import { useState } from "react";
import type { Facade, Picture } from "@/lib/library";

/** Facades as sheet tabs (A2.1, A2.2, ...) over the approved rendering or the elevation, with the material keynotes. */
export function FacadeViewer({ facades, elevations, renderings = {}, planName }: {
  facades: Facade[]; elevations: Record<string, Picture>; renderings?: Record<string, string>; planName: string;
}) {
  const [active, setActive] = useState(0);
  const [view, setView] = useState<"rendering" | "drawing">("rendering");
  if (!facades.length) return <p className="text-graphite">No facades yet.</p>;
  const f = facades[active];
  const pic = elevations[f.label];
  const rendering = renderings[f.label];
  const showRendering = rendering && view === "rendering";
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
        {rendering && (
          <div className="flex justify-end gap-1 border-x border-ink bg-paper px-4 pt-3 text-sm" role="group" aria-label="View">
            {(["rendering", "drawing"] as const).map((v) => (
              <button key={v} type="button" onClick={() => setView(v)} aria-pressed={view === v}
                className={`border px-3 py-1 ${view === v ? "border-ink bg-trace font-medium" : "border-poche text-graphite hover:border-ink"}`}>
                {v === "rendering" ? "Rendering" : "Elevation"}
              </button>
            ))}
          </div>
        )}
        <div className={`border-x border-b border-ink bg-paper ${showRendering ? "p-2 sm:p-3" : "p-4 sm:p-8"}`}>
          {showRendering ? (
            <figure>
              <Image key={rendering} src={rendering} width={1536} height={1024} priority={active === 0}
                alt={`${planName}, facade ${f.label}, AI rendering`} className="h-auto w-full" sizes="(min-width: 1024px) 60vw, 100vw" />
              <figcaption className="mt-2 text-sm text-graphite">AI concept rendering of facade {f.label}. Actual homes vary.</figcaption>
            </figure>
          ) : pic ? (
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
