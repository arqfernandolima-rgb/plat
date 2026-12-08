import Form from "next/form";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import {
  type Query, type Template, assetsFor, baths, beds, feet, garage, getLibrary, parseQuery, search, sf, stories, statusLabel,
} from "@/lib/library";

export default function LibraryPage({ searchParams }: PageProps<"/">) {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-10 sm:px-6">
      <h1 className="condensed text-5xl font-semibold tracking-tight sm:text-6xl">Template library</h1>
      <p className="mt-3 max-w-2xl text-lg text-graphite">
        Released plans with their facades, materials and drawing sets. Find a plan, open it in AutoCAD and save it
        into a community.
      </p>
      <Suspense fallback={<SearchForm query={{ q: "" }} />}>
        <Results searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function Results({ searchParams }: { searchParams: PageProps<"/">["searchParams"] }) {
  const query = parseQuery(await searchParams);
  const { templates, source } = await getLibrary();
  const hits = search(templates, query);
  const filtered = Boolean(query.q || query.beds || query.stories || query.sf || query.lot);
  return (
    <>
      <SearchForm query={query} />
      <div className="mt-10 flex items-baseline justify-between gap-4 border-b border-ink pb-2">
        <p className="condensed text-xl font-semibold">
          {hits.length} {hits.length === 1 ? "plan" : "plans"}
          {filtered && <span className="font-normal text-graphite"> of {templates.length}</span>}
        </p>
        <p className="text-sm text-graphite">{source === "snapshot" ? "Demo data" : "Live data"}</p>
      </div>
      {hits.length ? (
        <ul className="mt-8 grid gap-x-8 gap-y-12 md:grid-cols-2 xl:grid-cols-3">
          {hits.map((t) => <Card key={t.id} t={t} />)}
        </ul>
      ) : (
        <div className="mt-10 max-w-xl">
          <p className="text-lg">No plans match these filters.</p>
          <p className="mt-1 text-graphite">Remove a filter or search for a style, material or plan name instead.</p>
          <Link href="/" className="mt-4 inline-block underline decoration-npblue decoration-2 underline-offset-4">
            Show all plans
          </Link>
        </div>
      )}
    </>
  );
}

const field = "h-11 border border-ink bg-paper px-3 text-base";

function Select({ name, label, value, options }: {
  name: string; label: string; value?: number; options: [number, string][];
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

function SearchForm({ query }: { query: Query }) {
  return (
    <Form action="/" className="mt-8 flex flex-wrap items-end gap-3">
      <label className="flex min-w-64 flex-[1_1_22rem] flex-col gap-1 text-sm text-graphite">
        Search
        <input
          name="q"
          type="search"
          defaultValue={query.q}
          placeholder="Plan name, style or material, like stone or Dutch gable"
          className={`${field} w-full text-ink placeholder:text-graphite/70`}
        />
      </label>
      <Select name="beds" label="Bedrooms" value={query.beds} options={[[2, "2+"], [3, "3+"], [4, "4+"], [5, "5+"]]} />
      <Select name="stories" label="Stories" value={query.stories} options={[[1, "1"], [2, "2"]]} />
      <Select name="sf" label="Heated area" value={query.sf}
        options={[[1500, "Up to 1,500 sf"], [2000, "Up to 2,000 sf"], [2500, "Up to 2,500 sf"], [3000, "Up to 3,000 sf"]]} />
      <Select name="lot" label="Lot width" value={query.lot}
        options={[[40, "40' or less"], [45, "45' or less"], [50, "50' or less"], [60, "60' or less"]]} />
      <button type="submit" className="h-11 bg-ink px-6 font-medium text-paper hover:bg-graphite">
        Search
      </button>
    </Form>
  );
}

function Card({ t }: { t: Template }) {
  const assets = assetsFor(t.plan_code);
  const first = t.facades.map((f) => assets.elevations[f.label]).find(Boolean);
  const specs: [string, string][] = [
    ["Beds", beds(t)], ["Baths", baths(t)], ["Garage", garage(t)], ["Heated", `${sf(t.heated_sf)} sf`],
    ["Lot", feet(t.min_lot_width_ft)],
  ];
  return (
    <li>
      <Link href={`/templates/${t.plan_code}`} className="group block">
        <div className="relative aspect-[2/1] overflow-hidden border border-poche bg-trace group-hover:border-ink">
          {first ? (
            <Image src={first.src} width={first.w} height={first.h} alt={`${t.plan_name} front elevation`}
              className="h-full w-full bg-paper object-contain p-2" />
          ) : (
            <p className="absolute inset-0 grid place-items-center text-sm text-graphite">No drawings yet</p>
          )}
        </div>
        <div className="mt-3 flex items-baseline justify-between gap-3">
          <h2 className="condensed text-3xl font-semibold tracking-tight group-hover:underline group-hover:decoration-npblue group-hover:decoration-4 group-hover:underline-offset-4">
            {t.plan_name}
          </h2>
          <span className="condensed shrink-0 text-lg text-graphite">
            {t.status !== "released" && <span className="mr-2 bg-npblue px-1.5 py-0.5 text-sm text-ink">{statusLabel[t.status]}</span>}
            {t.plan_code}
          </span>
        </div>
        <p className="text-graphite">
          {[t.collection, t.division.name, stories(t)].filter(Boolean).join(", ")}
        </p>
        <dl className="mt-3 grid grid-cols-5 border-t border-ink">
          {specs.map(([k, v]) => (
            <div key={k} className="border-r border-poche py-2 pr-2 last:border-r-0 [&:not(:first-child)]:pl-2">
              <dt className="text-xs text-graphite">{k}</dt>
              <dd className="condensed text-lg font-semibold">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-1 text-sm text-graphite">
          Facades {t.facades.map((f) => f.label).join(", ") || "none yet"}
        </p>
      </Link>
    </li>
  );
}
