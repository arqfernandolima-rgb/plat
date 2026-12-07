import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import {
  assetsFor, baths, beds, feet, garage, getLibrary, getTemplate, sf, statusLabel, stories,
} from "@/lib/library";
import { FacadeViewer } from "./facade-viewer";

export async function generateStaticParams() {
  const { templates } = await getLibrary();
  return templates.map((t) => ({ code: t.plan_code }));
}

export async function generateMetadata({ params }: PageProps<"/templates/[code]">): Promise<Metadata> {
  const t = await getTemplate((await params).code);
  return { title: t ? `${t.plan_name} ${t.plan_code}` : "Plan not found" };
}

const kb = (n: number) => (n > 1e6 ? `${(n / 1e6).toFixed(1)} MB` : `${Math.round(n / 1e3)} KB`);

export default async function TemplatePage({ params }: PageProps<"/templates/[code]">) {
  const t = await getTemplate((await params).code);
  if (!t) notFound();
  const assets = assetsFor(t.plan_code);
  const footprint = t.footprint_ft.w && t.footprint_ft.d ? `${Number(t.footprint_ft.w)}' x ${Number(t.footprint_ft.d)}'` : "–";
  const schedule: [string, string][] = [
    ["Stories", stories(t)], ["Bedrooms", beds(t)], ["Bathrooms", baths(t)],
    ["Garage", `${garage(t)}${t.garage_load ? `, ${t.garage_load}-load` : ""}`],
    ["Heated area", `${sf(t.heated_sf)} sf`], ["Footprint", footprint], ["Minimum lot width", feet(t.min_lot_width_ft)],
    ["Owner's suite", t.owner_suite ?? "–"], ["Foundation", t.foundation ?? "–"],
    ["Plate height", feet(t.plate_height_ft)], ["Roof", t.roof_pitch ?? "–"], ["Swings", t.swings.join(" and ")],
    ["Archetype", t.archetype ? `${t.archetype}, ${t.archetype_name}` : "–"],
  ];
  const heated = t.rooms.filter((r) => r.type !== "uncond");
  const titleBlock = (
    <div className="border-b border-ink pb-4">
      <p className="text-graphite">{[t.collection, `${t.division.name} (${t.division.code})`].filter(Boolean).join(", ")}</p>
      <h1 className="condensed mt-1 text-6xl font-semibold leading-none tracking-tight">{t.plan_name}</h1>
      <p className="condensed mt-2 text-xl">
        Plan {t.plan_code}, revision {t.revision}
        <span className="ml-3 bg-npblue px-2 py-0.5 text-base">{statusLabel[t.status]}</span>
      </p>
    </div>
  );

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 sm:px-6">
      <Link href="/" className="text-sm text-graphite underline decoration-npblue decoration-2 underline-offset-4">
        Template library
      </Link>
      <div className="mt-6 grid gap-x-12 gap-y-10 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="min-w-0">
          <div className="mb-8 lg:hidden">{titleBlock}</div>
          <FacadeViewer facades={t.facades} elevations={assets.elevations} planName={t.plan_name} />

          <section className="mt-14" aria-labelledby="plan">
            <h2 id="plan" className="condensed border-b border-ink pb-2 text-2xl font-semibold">
              Floor plan <span className="font-normal text-graphite">A1.0</span>
            </h2>
            {assets.plan ? (
              <Image src={assets.plan.src} width={assets.plan.w} height={assets.plan.h}
                alt={`${t.plan_name} floor plan`} className="mx-auto mt-6 h-auto w-full max-w-xl" />
            ) : (
              <p className="mt-4 text-graphite">No floor plan drawing yet.</p>
            )}
          </section>

          <section className="mt-14" aria-labelledby="rooms">
            <h2 id="rooms" className="condensed border-b border-ink pb-2 text-2xl font-semibold">
              Room schedule <span className="font-normal text-graphite">{heated.length} heated rooms</span>
            </h2>
            <table className="mt-2 w-full text-left">
              <thead className="text-sm text-graphite">
                <tr className="border-b border-poche">
                  <th className="py-2 font-normal">Room</th>
                  <th className="py-2 font-normal">Size</th>
                  <th className="py-2 text-right font-normal">Area</th>
                </tr>
              </thead>
              <tbody>
                {t.rooms.map((r) => (
                  <tr key={r.id} className="border-b border-poche/60">
                    <td className="py-2">{r.name}{r.type === "uncond" && <span className="text-graphite"> (unheated)</span>}</td>
                    <td className="condensed py-2 text-lg">{r.w_ft && r.d_ft ? `${Number(r.w_ft)}' x ${Number(r.d_ft)}'` : "–"}</td>
                    <td className="condensed py-2 text-right text-lg">{sf(Number(r.area_sf))} sf</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>

          {t.options.length > 0 && (
            <section className="mt-14" aria-labelledby="options">
              <h2 id="options" className="condensed border-b border-ink pb-2 text-2xl font-semibold">Options</h2>
              <ul className="mt-2">
                {t.options.map((o) => (
                  <li key={o.code} className="flex justify-between gap-4 border-b border-poche/60 py-2">
                    <span>{o.label}</span>
                    <span className="text-graphite">Layer {o.layer}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </div>

        <aside className="lg:sticky lg:top-6 lg:self-start">
          <div className="hidden lg:block">{titleBlock}</div>
          <dl>
            {schedule.map(([k, v]) => (
              <div key={k} className="grid grid-cols-[9rem_1fr] gap-3 border-b border-poche/60 py-2">
                <dt className="text-graphite">{k}</dt>
                <dd>{v}</dd>
              </div>
            ))}
          </dl>

          <h2 className="condensed mt-8 text-xl font-semibold">Files</h2>
          <ul className="mt-2 border-t border-ink">
            {assets.files.map((f) => (
              <li key={f.href} className="border-b border-poche/60">
                <a href={f.href} download className="flex justify-between gap-3 py-2 hover:bg-trace">
                  <span className="underline decoration-npblue decoration-2 underline-offset-4">{f.label}</span>
                  <span className="text-graphite">{kb(f.bytes)}</span>
                </a>
              </li>
            ))}
            {!assets.files.length && <li className="py-2 text-graphite">No files yet.</li>}
          </ul>
          <button type="button" disabled className="mt-5 h-11 w-full border border-poche text-graphite">
            Open in AutoCAD
          </button>
          <p className="mt-2 text-sm text-graphite">Opening and saving into a community comes with the AutoCAD plugin.</p>
          {t.public_reference?.url && (
            <p className="mt-6 text-sm text-graphite">
              Based on the public listing{t.public_reference.community ? ` at ${t.public_reference.community}` : ""}.{" "}
              <a href={t.public_reference.url} className="underline decoration-npblue decoration-2 underline-offset-4"
                target="_blank" rel="noreferrer">View listing</a>
            </p>
          )}
        </aside>
      </div>
    </main>
  );
}
