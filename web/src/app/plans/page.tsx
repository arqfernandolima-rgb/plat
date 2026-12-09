import type { Metadata } from "next";
import Form from "next/form";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import {
  type Query, type Template, assetsFor, baths, beds, costRange, feet, garage, getApprovedRenderings, getForma, getLibrary, moneyRange, needsReview,
  parseQuery, search, sf, stories, statusLabel, usedIn,
} from "@/lib/library";
import { link, ReviewTag, Score } from "../ui";

export const metadata: Metadata = { title: "Plan Library" };

export default function LibraryPage({ searchParams }: PageProps<"/plans">) {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-10 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-6">
        <div>
          <h1 className="lettering text-5xl font-semibold tracking-tight sm:text-6xl">Plan Library</h1>
          <p className="mt-3 max-w-2xl text-lg text-graphite">
            Every plan the builder owns, whichever division drew it, with its facades, drawing set, cost range and the
            states it&apos;s used in.
          </p>
        </div>
        <Link href="/plans/new" className="inline-flex h-11 items-center bg-ink px-5 font-medium text-paper hover:bg-graphite">Add a plan</Link>
      </div>
      <Suspense fallback={<SearchForm query={{ q: "" }} states={[]} />}>
        <Results searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Results({ searchParams }: { searchParams: PageProps<"/plans">["searchParams"] }) {
  const query = parseQuery(await searchParams);
  const { templates, source } = await getLibrary();
  const renderings = await getApprovedRenderings();
  const forma = await getForma();
  const hits = search(templates, query);
  const filtered = Boolean(query.q || query.beds || query.stories || query.sf || query.lot || query.state || query.price || query.health);
  const review = templates.filter(needsReview).length;
  const states = [...new Set(templates.flatMap(usedIn))].sort();
  return (
    <>
      <SearchForm query={query} states={states} />
      <div className="mt-10 flex flex-wrap items-baseline justify-between gap-4 border-b border-ink pb-2">
        <p className="lettering text-xl font-semibold">
          {hits.length} {hits.length === 1 ? "plan" : "plans"}
          {filtered && <span className="font-normal text-graphite"> of {templates.length}</span>}
        </p>
        <p className="flex gap-5 text-sm text-graphite">
          {review > 0 && <Link href="/plans/review" className={link}>{review} plans need review</Link>}
          <Link href="/plans/renderings" className={link}>Renderings</Link>
          <span>{source === "snapshot" ? "Demo data" : "Live data"}</span>
        </p>
      </div>
      {hits.length ? (
        <ul className="mt-8 grid gap-x-8 gap-y-12 md:grid-cols-2 xl:grid-cols-3">
          {hits.map((t) => <Card key={t.id} t={t} renderings={renderings[t.plan_code] ?? {}} inForma={Boolean(forma[t.plan_code])} />)}
        </ul>
      ) : (
        <div className="mt-10 max-w-xl">
          <p className="text-lg">No plans match these filters.</p>
          <p className="mt-1 text-graphite">Remove a filter or search for a style, material, community or plan name instead.</p>
          <Link href="/plans" className={`mt-4 inline-block ${link}`}>Show all plans</Link>
        </div>
      )}
    </>
  );
}

const field = "h-11 border border-ink bg-paper px-3 text-base";

function Select({ name, label, value, options }: {
  name: string; label: string; value?: number | string; options: [number | string, string][];
}) {
  return (
    <label className="flex flex-col gap-1 text-sm text-graphite">
      {label}
      <select name={name} defaultValue={value ?? ""} className={`${field} min-w-28 text-ink`}>
        <option value="">Any</option>
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
}

function SearchForm({ query, states }: { query: Query; states: string[] }) {
  return (
    <Form action="/plans" className="mt-8 flex flex-wrap items-end gap-3">
      <label className="flex min-w-64 flex-[1_1_22rem] flex-col gap-1 text-sm text-graphite">
        Search
        <input
          name="q"
          type="search"
          defaultValue={query.q}
          placeholder="Plan, style or material, like stone or farmhouse"
          className={`${field} w-full text-ink placeholder:text-graphite/70`}
        />
      </label>
      <Select name="beds" label="Bedrooms" value={query.beds} options={[[2, "2+"], [3, "3+"], [4, "4+"], [5, "5+"]]} />
      <Select name="stories" label="Stories" value={query.stories} options={[[1, "1"], [2, "2"]]} />
      <Select name="sf" label="Heated area" value={query.sf}
        options={[[1500, "Up to 1,500 sf"], [2000, "Up to 2,000 sf"], [2500, "Up to 2,500 sf"], [3000, "Up to 3,000 sf"]]} />
      <Select name="lot" label="Lot width" value={query.lot}
        options={[[40, "40' or less"], [45, "45' or less"], [50, "50' or less"], [60, "60' or less"]]} />
      <Select name="state" label="Used in" value={query.state} options={states.map((s) => [s, s])} />
      <Select name="price" label="Build cost" value={query.price}
        options={[[150000, "From $150k or less"], [200000, "From $200k or less"], [250000, "From $250k or less"]]} />
      <Select name="health" label="Health" value={query.health}
        options={[["complete", "Complete"], ["gaps", "Has gaps"], ["review", "Needs review"]]} />
      <button type="submit" className="h-11 bg-ink px-6 font-medium text-paper hover:bg-graphite">
        Search
      </button>
    </Form>
  );
}

function Card({ t, renderings, inForma }: { t: Template; renderings: Record<string, string>; inForma: boolean }) {
  const assets = assetsFor(t);
  const first = t.facades.map((f) => assets.elevations[f.label]).find(Boolean);
  const rendering = t.facades.map((f) => renderings[f.label]).find(Boolean);
  const cost = costRange(t);
  const states = usedIn(t);
  const specs: [string, string][] = [
    ["Beds", beds(t)], ["Baths", baths(t)], ["Garage", garage(t)], ["Heated sf", sf(t.heated_sf)],
    ["Lot", feet(t.min_lot_width_ft)],
  ];
  return (
    <li>
      <Link href={`/plans/${t.plan_code}`} className="group block">
        <div className="relative aspect-[2/1] overflow-hidden border border-poche bg-trace group-hover:border-ink">
          {rendering ? (
            <Image src={rendering} fill sizes="(min-width: 1280px) 33vw, (min-width: 768px) 50vw, 100vw"
              alt={`${t.plan_name}, AI rendering`} className="object-cover" />
          ) : first ? (
            <Image src={first.src} width={first.w} height={first.h} alt={`${t.plan_name} front elevation`}
              className="h-full w-full bg-paper object-contain p-2" />
          ) : (
            <p className="absolute inset-0 grid place-items-center text-sm text-graphite">No drawings yet</p>
          )}
          {inForma && <span className="absolute left-0 top-0 bg-paper/90 px-2 py-0.5 text-xs text-ink">In Forma</span>}
        </div>
        <div className="mt-3 flex items-baseline justify-between gap-3">
          <h2 className="lettering text-3xl font-semibold tracking-tight group-hover:underline group-hover:decoration-npblue group-hover:decoration-4 group-hover:underline-offset-4">
            {t.plan_name}
          </h2>
          <span className="lettering shrink-0 text-lg text-graphite">
            {t.status !== "released" && <span className="mr-2 bg-npblue px-1.5 py-0.5 text-sm text-ink">{statusLabel[t.status]}</span>}
            {t.plan_code}
          </span>
        </div>
        <p className="text-graphite">
          {[t.collection, t.division.name, stories(t)].filter(Boolean).join(", ")}
        </p>
        <dl className="mt-3 grid grid-cols-[1fr_1fr_1.25fr_1.4fr_1fr] border-t border-ink">
          {specs.map(([k, v]) => (
            <div key={k} className="border-r border-poche py-2 pr-2 last:border-r-0 [&:not(:first-child)]:pl-2">
              <dt className="text-xs text-graphite">{k}</dt>
              <dd className="lettering whitespace-nowrap text-lg font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        <div className="flex items-baseline justify-between gap-3 border-t border-poche pt-2">
          <span className="lettering text-lg">{cost ? moneyRange(cost) : <span className="text-graphite">No cost yet</span>}
            {cost && <span className="ml-1 text-sm text-graphite">to build</span>}</span>
          <Score health={t.health} size="sm" />
        </div>
        <p className="mt-1 flex justify-between gap-3 text-sm text-graphite">
          <span>
            {states.length ? `Used in ${states.join(", ")}` : "Not used yet"}
          </span>
          <ReviewTag t={t} />
        </p>
      </Link>
    </li>
  );
}
