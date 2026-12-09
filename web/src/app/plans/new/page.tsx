import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { readSession } from "@/lib/aps/session";
import { getLibrary } from "@/lib/library";
import { link } from "../../ui";
import { AddPlan } from "./add-plan";

export const metadata: Metadata = { title: "Add a plan", robots: { index: false } };
export const maxDuration = 300; // publishing the plan into Forma uploads its files one by one

export default function AddPlanPage() {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 sm:px-6">
      <Link href="/plans" className={`text-sm text-graphite ${link}`}>Plan Library</Link>
      <h1 className="lettering mt-6 text-5xl font-semibold tracking-tight sm:text-6xl">Add a plan</h1>
      <p className="mt-3 max-w-2xl text-lg text-graphite">
        Upload the plan&apos;s drawing. Plat reads it against the drawing standard, compares the floor plan with every
        plan in the library and gives it a first score. A clean, new plan goes into the library; a possible duplicate or
        a drawing that falls short goes to Needs review.
      </p>
      <Suspense fallback={<p className="mt-10 text-graphite">Loading the library.</p>}>
        <Setup />
      </Suspense>
    </main>
  );
}

async function Setup() {
  const [{ templates }, session] = await Promise.all([getLibrary(), readSession()]);
  const divisions = [...new Map(templates.map((t) => [t.division.code, { code: t.division.code, name: t.division.name }])).values()]
    .sort((a, b) => a.name.localeCompare(b.name));
  const collections: Record<string, string[]> = {};
  for (const t of templates) if (t.collection) collections[t.division.code] = [...new Set([...(collections[t.division.code] ?? []), t.collection])].sort();
  const archetypes = [...new Map(templates.filter((t) => t.archetype).map((t) => [t.archetype!, `${t.archetype} ${t.archetype_name ?? ""}`.trim()])).entries()]
    .sort(([a], [b]) => a.localeCompare(b));
  return <AddPlan divisions={divisions} collections={collections} archetypes={archetypes} user={session?.user ?? (session ? "your Autodesk account" : null)} />;
}
