import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCommunities, getCommunityHealth } from "@/lib/library";
import { PlatMark } from "../../../brand";
import { HealthPanel, OverallChip } from "../../../health";

export const metadata: Metadata = { title: "Community health card", robots: { index: false } };

export async function generateStaticParams() {
  return (await getCommunities()).filter((c) => c.acc_project_id || c.source === "plat").map((c) => ({ slug: c.slug }));
}

/** A community health card made to sit in Forma Insights (a partner card shows this page in an iframe). */
export default async function HealthCard({ params }: PageProps<"/cards/community/[slug]">) {
  const { slug } = await params;
  const h = await getCommunityHealth(slug);
  if (!h) notFound();
  return (
    <main className="flex h-dvh flex-col bg-paper px-4 py-3">
      <header className="flex items-baseline justify-between gap-3 border-b border-ink pb-2 mb-3">
        <h1 className="lettering truncate text-xl font-semibold leading-tight">
          {h.name} <span className="font-normal text-graphite">{[h.city && `${h.city}, ${h.state ?? ""}`, h.code].filter(Boolean).join(", ")}</span>
        </h1>
        <p className="flex shrink-0 items-center gap-3">
          <OverallChip h={h} />
          <span className="flex items-center gap-1.5 text-lg font-bold tracking-tight"><PlatMark size={18} />Plat</span>
        </p>
      </header>
      <div className="min-h-0 flex-1">
        <HealthPanel h={h} compact plat={`/communities/${h.slug}`} />
      </div>
    </main>
  );
}
