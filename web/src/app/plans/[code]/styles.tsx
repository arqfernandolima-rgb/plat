import Image from "next/image";
import type { Picture, Template } from "@/lib/library";

const k = (n: number) => `$${Math.round(n / 1000).toLocaleString("en-US")}k`;

/** Every facade side by side: the approved rendering (or the elevation drawing until there is one), the style and
 * what it costs to build. One view, no tabs. */
export function StyleStrip({ t, elevations, renderings, forma }: {
  t: Template; elevations: Record<string, Picture>; renderings: Record<string, string>;
  forma: Record<string, { url: string | null; version: number }>;
}) {
  if (!t.facades.length) return <p className="text-graphite">No facades yet.</p>;
  const cols = t.facades.length >= 3 ? "lg:grid-cols-3" : t.facades.length === 2 ? "lg:grid-cols-2" : "";
  return (
    <section aria-labelledby="styles" className="mt-8">
      <h2 id="styles" className="sr-only">Styles and cost to build</h2>
      <ul className={`grid gap-x-6 gap-y-10 sm:grid-cols-2 ${cols}`}>
        {t.facades.map((f, i) => {
          const rendering = renderings[f.label];
          const pic = elevations[f.label];
          const cost = t.cost?.facades.find((c) => c.label === f.label);
          return (
            <li key={f.label} className="min-w-0">
              <figure className="relative aspect-[3/2] overflow-hidden border border-ink bg-paper">
                {rendering ? (
                  <Image src={rendering} fill priority={i === 0} sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                    alt={`${t.plan_name}, facade ${f.label}, ${f.style}, AI rendering`} className="object-cover" />
                ) : pic ? (
                  <Image src={pic.src} fill priority={i === 0} sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                    alt={`${t.plan_name} front elevation, facade ${f.label}`} className="object-contain p-3" />
                ) : (
                  <span className="flex h-full items-center justify-center text-graphite">No drawing for facade {f.label} yet</span>
                )}
                {rendering && (
                  <figcaption className="absolute bottom-0 left-0 bg-paper/90 px-2 py-0.5 text-xs text-graphite">AI concept rendering</figcaption>
                )}
              </figure>
              <div className="mt-3 flex items-baseline justify-between gap-3 border-b border-ink pb-2">
                <p className="min-w-0">
                  <span className="condensed block text-sm text-graphite">A2.{i + 1} Facade {f.label}</span>
                  <span className="condensed block truncate text-2xl font-semibold">{f.style}</span>
                </p>
                {cost && (
                  <p className="shrink-0 text-right">
                    <span className="condensed block text-2xl font-semibold">{k(cost.low)}–{k(cost.high)}</span>
                    <span className="block text-sm text-graphite">
                      ${Math.round(cost.low / t.heated_sf)}–${Math.round(cost.high / t.heated_sf)} per sf
                    </span>
                  </p>
                )}
              </div>
              {f.description && <p className="mt-2 text-graphite">{f.description}.</p>}
              {rendering && forma[f.label]?.url && (
                <a href={forma[f.label].url!} target="_blank" rel="noreferrer"
                  className="mt-2 inline-block text-sm underline decoration-npblue decoration-2 underline-offset-4">
                  Rendering in Forma, version {forma[f.label].version}
                </a>
              )}
              <details className="mt-2 text-sm">
                <summary className="cursor-pointer text-graphite hover:text-ink">
                  {f.materials.length} materials{rendering && pic ? " and the elevation drawing" : ""}
                </summary>
                <ul className="mt-2">
                  {f.materials.map((m) => (
                    <li key={m.code} className="flex items-center gap-3 border-b border-poche/60 py-1.5">
                      <span className="condensed w-16 shrink-0 rounded-full border border-ink px-2 text-center">{m.code}</span>
                      <span>{m.description}</span>
                    </li>
                  ))}
                </ul>
                {rendering && pic && (
                  <Image src={pic.src} width={pic.w} height={pic.h} alt={`${t.plan_name} front elevation, facade ${f.label}`}
                    className="mt-3 h-auto w-full border border-poche bg-paper p-2" />
                )}
              </details>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
