import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { loadCommunity, STATES } from "@/lib/aps/onboard";
import { readSession } from "@/lib/aps/session";
import {
  assetsFor, baths, beds, getApprovedRenderings, getCommunities, getForma, getLibrary, needsReview,
} from "@/lib/library";
import { link } from "../../ui";
import { type Division, type PlanChoice, type Prefill, Wizard } from "./wizard";

export const metadata: Metadata = { title: "Onboard a community", robots: { index: false } };
export const maxDuration = 300; // copying models walks the plan library project file by file

export default function NewCommunityPage({ searchParams }: PageProps<"/communities/new">) {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 sm:px-6">
      <Link href="/communities" className={`text-sm text-graphite ${link}`}>Communities</Link>
      <h1 className="condensed mt-6 text-5xl font-semibold tracking-tight sm:text-6xl">Onboard a community</h1>
      <p className="mt-3 max-w-2xl text-lg text-graphite">
        Creates the community&apos;s project in Forma with the standard folders and custom attributes, copies in the
        models it builds from the plan library, and paints a picture for its card.
      </p>
      <Suspense fallback={<p className="mt-10 text-graphite">Loading the plan library.</p>}>
        <Setup searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

const suggestCode = (name: string) => {
  const words = name.toUpperCase().replace(/[^A-Z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  if (!words.length) return "";
  if (words.length === 1) return words[0].slice(0, 4);
  return (words.slice(0, -1).map((w) => w[0]).join("") + words.at(-1)!.slice(0, 3)).slice(0, 6);
};

async function Setup({ searchParams }: { searchParams: PageProps<"/communities/new">["searchParams"] }) {
  const sp = await searchParams;
  const from = (Array.isArray(sp.from) ? sp.from[0] : sp.from) ?? "";
  const [{ templates }, renderings, forma, communities, session] = await Promise.all([
    getLibrary(), getApprovedRenderings(), getForma(), getCommunities(), readSession(),
  ]);

  const plans: PlanChoice[] = templates.filter((t) => !t.legacy && t.status !== "retired").map((t) => {
    const elevation = t.facades.map((f) => assetsFor(t.plan_code).elevations[f.label]).find(Boolean);
    return {
      code: t.plan_code, name: t.plan_name, division: t.division.code, collection: t.collection,
      beds: beds(t), baths: baths(t), sf: t.heated_sf, stories: Number(t.stories), lot: t.min_lot_width_ft,
      image: t.facades.map((f) => renderings[t.plan_code]?.[f.label]).find(Boolean) ?? null,
      elevation: elevation?.src ?? null,
      inForma: Boolean(forma[t.plan_code]?.files.some((f) => f.role === "plan_dwg")),
      review: needsReview(t),
    };
  });

  const divisions = new Map<string, Division>();
  for (const t of templates) divisions.set(t.division.code, { code: t.division.code, name: t.division.name, state: t.division.state });
  for (const c of communities) if (!divisions.has(c.division.code)) divisions.set(c.division.code, { ...c.division, state: c.state });

  // Starting from a directory community (or a half-finished onboarding) fills the form in.
  let prefill: Prefill | null = null;
  let notice: React.ReactNode = null;
  const c = from ? communities.find((x) => x.slug === from) : undefined;
  if (from && !c) notice = <>There&apos;s no community called {from} in the directory, so this starts blank.</>;
  if (c) {
    const row = await loadCommunity(c.id).catch(() => null);
    const finished = Boolean(c.onboarded_at || (c.acc_project_id && !row?.onboarding));
    if (finished) {
      notice = <><Link href={`/communities/${c.slug}`} className={link}>{c.name}</Link> is already in Forma.</>;
    } else {
      const offered = (row?.onboarding?.models ?? c.models.map((m) => m.plan_code)).filter((code) => plans.some((p) => p.code === code && p.inForma));
      prefill = {
        id: c.id, slug: c.slug, name: c.name, code: c.code ?? suggestCode(c.name), division: c.division.code,
        address_line: c.address_line ?? "", city: c.city ?? "", state: c.state && STATES[c.state] ? c.state : "",
        postal_code: c.postal_code ?? "", latitude: c.latitude != null ? String(c.latitude) : "",
        longitude: c.longitude != null ? String(c.longitude) : "", lots_planned: c.lots_planned ? String(c.lots_planned) : "",
        models: offered, project_name: row?.onboarding?.project_name ?? "",
        hub: row?.acc_hub_id ?? null, project: row?.acc_project_id ?? null, forma_url: row?.forma_url ?? c.forma_url ?? null,
        picture_url: row?.picture_url ?? c.picture_url ?? null, stage: row?.onboarding?.stage ?? null,
      };
    }
  }

  const live = communities.find((x) => x.acc_project_id);
  const homeHub = live ? await hubOf(live.id) : null;
  return (
    <>
      {notice && <p role="status" className="mt-8 border-l-4 border-ink bg-trace px-4 py-3">{notice}</p>}
      <Wizard
        plans={plans}
        divisions={[...divisions.values()].sort((a, b) => a.name.localeCompare(b.name))}
        states={Object.entries(STATES).map(([code, s]) => ({ code, name: s.name }))}
        takenCodes={communities.filter((x) => x.code && x.id !== c?.id).map((x) => x.code!)}
        prefill={prefill}
        homeHub={homeHub}
        user={session ? session.user ?? "your Autodesk account" : null}
      />
    </>
  );
}

/** The hub of a community already in Forma, to preselect the same hub for the next one. */
async function hubOf(id: string) {
  try {
    return (await loadCommunity(id)).acc_hub_id;
  } catch {
    return null;
  }
}
