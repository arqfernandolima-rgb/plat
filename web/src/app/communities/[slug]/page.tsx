import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import sample from "@/data/community_sample.json";
import {
  type Community, type Lot, type Template, assetsFor, costRange, day, formaUrl, getApprovedRenderings, getCommunities,
  getCommunity, getLibrary, inForma, inProgress, lotStatusLabel, money, moneyRange, sf,
} from "@/lib/library";
import { link, LotBar, LotMeter } from "../../ui";
import { PictureButton } from "../picture-button";

export async function generateStaticParams() {
  return (await getCommunities()).map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }: PageProps<"/communities/[slug]">): Promise<Metadata> {
  const c = await getCommunity((await params).slug);
  return { title: c ? c.name : "Community not found" };
}

type SampleLot = (typeof sample.lots)[number];

export default async function CommunityPage({ params }: PageProps<"/communities/[slug]">) {
  const c = await getCommunity((await params).slug);
  if (!c) notFound();
  const [{ templates }, renderings] = await Promise.all([getLibrary(), getApprovedRenderings()]);
  const plans = new Map(templates.map((t) => [t.plan_code, t]));
  const site = sample.slug === c.slug ? sample : null;
  const live = inForma(c);
  const url = formaUrl(c);
  const adopted = c.source === "plat" || live;
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 sm:px-6">
      <Link href="/communities" className={`text-sm text-graphite ${link}`}>Communities</Link>
      <div className="mt-6 flex flex-wrap items-end justify-between gap-6 pb-4">
        <div>
          <p className="text-graphite">{[c.metro, c.division.name !== c.metro ? `${c.division.name} division` : null].filter(Boolean).join(", ")}</p>
          <h1 className="condensed mt-1 text-6xl font-semibold leading-none tracking-tight">{c.name}</h1>
          <p className="condensed mt-2 text-xl">{c.city}, {c.state}{c.code && <span className="text-graphite">, code {c.code}</span>}</p>
        </div>
        <div className="flex flex-col items-end gap-2">
          {live && url ? (
            <a href={url} target="_blank" rel="noreferrer" className="inline-flex h-11 items-center bg-ink px-5 font-medium text-paper hover:bg-graphite">
              Open in Forma
            </a>
          ) : (
            <Link href={`/communities/new?from=${c.slug}`} className="inline-flex h-11 items-center bg-ink px-5 font-medium text-paper hover:bg-graphite">
              {inProgress(c) ? "Continue onboarding" : "Onboard into Forma"}
            </Link>
          )}
        </div>
      </div>

      {live && (
        <section aria-label="At a glance" className="border border-ink">
          {c.picture_url && (
            <figure className="relative aspect-video border-b border-ink sm:aspect-[21/9]">
              <Image src={c.picture_url} alt={`Illustration of ${c.name}: houses in the community's models along a street`} fill priority
                sizes="(min-width: 1280px) 1248px, 100vw" className="object-cover" />
              <figcaption className="absolute bottom-0 left-0 bg-paper/90 px-2 py-0.5 text-xs">
                Illustration made up from the models&apos; approved renderings, not the site plan
              </figcaption>
            </figure>
          )}
          <dl className="grid sm:grid-cols-2 lg:grid-cols-4">
            <Cell label="Homesites"><LotMeter c={c} /></Cell>
            <Cell label="Models">
              <span className="condensed text-2xl font-semibold">{c.models.length}</span>
              <span className="block text-sm text-graphite">{c.models.map((m) => m.plan_name).join(", ")}</span>
            </Cell>
            <Cell label="Address">
              {c.address_line ?? "No street address yet"}
              <span className="block text-sm text-graphite">{[c.city && `${c.city}, ${c.state ?? ""}`, c.postal_code].filter(Boolean).join(" ")}</span>
            </Cell>
            <Cell label="Forma project">
              {url ? <a href={url} target="_blank" rel="noreferrer" className={link}>Project Files</a> : "Not linked"}
              <span className="block text-sm text-graphite">
                {c.onboarded_at ? `Onboarded ${day(c.onboarded_at)}` : c.provisioned_at ? `Set up ${day(c.provisioned_at)}` : ""}
              </span>
            </Cell>
          </dl>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ink px-4 py-3">
            <p className="text-sm text-graphite">
              {c.picture_url ? "The picture is made up for this page; houses and landscaping change with every new one." : "No picture yet."}
            </p>
            <PictureButton slug={c.slug} has={Boolean(c.picture_url)} />
          </div>
        </section>
      )}

      {c.lots.length > 0 && (
        <section className="mt-12" aria-labelledby="lots">
          <h2 id="lots" className="condensed border-b border-ink pb-2 text-2xl font-semibold">
            Lots <span className="font-normal text-graphite">{c.lots.length} sold in Phase 1</span>
          </h2>
          <div className="mt-4 max-w-xl"><LotBar c={c} /></div>
          {site && <SitePlan c={c} plans={plans} />}
          <LotTable c={c} plans={plans} lots={site?.lots ?? []} />
        </section>
      )}

      <section className="mt-14" aria-labelledby="models">
        <h2 id="models" className="condensed border-b border-ink pb-2 text-2xl font-semibold">
          {adopted ? "Plan models" : "Library plans offered here"} <span className="font-normal text-graphite">{c.models.length}</span>
        </h2>
        {!adopted && (
          <p className="mt-3 max-w-2xl text-graphite">
            Onboarding the community into Forma adopts these plans as its models.
          </p>
        )}
        <ul className="mt-6 grid gap-x-8 gap-y-10 sm:grid-cols-2 lg:grid-cols-4">
          {c.models.map((m) => {
            const t = plans.get(m.plan_code);
            const rendering = t?.facades.map((f) => renderings[m.plan_code]?.[f.label]).find(Boolean);
            const pic = t ? t.facades.map((f) => assetsFor(t.plan_code).elevations[f.label]).find(Boolean) : undefined;
            const cost = t ? costRange(t) : null;
            // Models copied by the onboarding wizard record the plan library file version they came from; older ones the revision.
            const byFile = Boolean(m.forma_url) && m.library_version != null;
            const behind = byFile ? m.source_version < m.library_version! : adopted && t && m.source_version < m.template_revision;
            return (
              <li key={m.plan_code}>
                <Link href={`/plans/${m.plan_code}`} className="group block">
                  <div className="relative aspect-[3/2] overflow-hidden border border-poche bg-paper group-hover:border-ink">
                    {rendering ? (
                      <Image src={rendering} alt={`${m.plan_name}, AI rendering`} fill sizes="(min-width: 1024px) 25vw, (min-width: 640px) 50vw, 100vw" className="object-cover" />
                    ) : pic && (
                      <Image src={pic.src} width={pic.w} height={pic.h} alt={`${m.plan_name} front elevation`} className="h-full w-full object-contain p-1" />
                    )}
                  </div>
                  <p className="condensed mt-2 text-2xl font-semibold group-hover:underline group-hover:decoration-npblue group-hover:decoration-4 group-hover:underline-offset-4">
                    {m.plan_name} <span className="text-lg font-normal text-graphite">{m.plan_code}</span>
                  </p>
                </Link>
                <p className="text-graphite">{m.beds} beds, {sf(m.heated_sf)} sf{cost ? `, ${moneyRange(cost)}` : ""}</p>
                <p className="text-sm text-graphite">
                  {adopted ? `Adopted ${day(m.adopted)} from ${byFile ? `library file version ${m.source_version}` : `revision ${m.source_version}`}${m.lots ? `, ${m.lots} lots` : ""}`
                    : m.collection ? `${m.collection} collection` : ""}
                  {behind && <span className="ml-2 bg-npblue px-1.5 py-0.5 text-ink">Template revised</span>}
                </p>
                {m.forma_url && <a href={m.forma_url} target="_blank" rel="noreferrer" className={`text-sm ${link}`}>Model in Forma</a>}
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-poche p-4 last:border-b-0 sm:border-r sm:[&:nth-child(2n)]:border-r-0 lg:border-b-0 lg:[&:nth-child(2n)]:border-r lg:last:border-r-0">
      <dt className="text-sm text-graphite">{label}</dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

const FILL: Record<string, string> = {
  sold: "var(--trace)", plans_generated: "var(--npblue)", permitted: "var(--poche)", started: "var(--graphite)", closed: "var(--ink)",
};
const DARK = new Set(["started", "closed"]);

/** The phase as a simple plat: lots along their streets, shaded by status, each house footprint at its setback. */
function SitePlan({ c, plans }: { c: Community; plans: Map<string, Template> }) {
  const blocks = Object.entries(sample.blocks) as [string, { street: string; lot_width: number; lot_depth: number }][];
  const gap = 40, street = 34;
  let x = 0;
  const groups = blocks.map(([b, spec]) => {
    const lots = c.lots.filter((l) => l.block === b).sort((p, q) => p.lot.localeCompare(q.lot));
    const g = { b, spec, lots, x0: x };
    x += lots.length * spec.lot_width + gap;
    return g;
  });
  const W = x - gap, H = Math.max(...blocks.map(([, s]) => s.lot_depth)) + street;
  const front = sample.setbacks_ft.front;
  return (
    <figure className="mt-8">
      <svg viewBox={`-4 -4 ${W + 8} ${H + 8}`} className="h-auto w-full max-w-5xl" role="img"
        aria-label={`Site plan of Phase 1 with ${c.lots.length} lots`}>
        {groups.map(({ b, spec, lots, x0 }) => {
          const top = H - street - spec.lot_depth;
          return (
            <g key={b}>
              <rect x={x0} y={H - street + 6} width={lots.length * spec.lot_width} height={street - 12} fill="var(--trace)" stroke="var(--ink)" strokeWidth={0.6} />
              <text x={x0 + (lots.length * spec.lot_width) / 2} y={H - street / 2 + 3.5} textAnchor="middle" fontSize={9} fill="var(--graphite)">
                {spec.street}
              </text>
              {lots.map((l, i) => {
                const t = l.plan_code ? plans.get(l.plan_code) : undefined;
                const lx = x0 + i * spec.lot_width;
                const fw = Number(t?.footprint_ft.w ?? 0), fd = Number(t?.footprint_ft.d ?? 0);
                const dark = DARK.has(l.status);
                return (
                  <a key={l.lot} href={`#lot-${l.block}-${l.lot}`} aria-label={`Lot ${l.block}-${l.lot}, ${l.plan_name}, ${lotStatusLabel[l.status]}`}>
                    <rect x={lx} y={top} width={spec.lot_width} height={spec.lot_depth} fill={FILL[l.status] ?? "var(--paper)"}
                      stroke="var(--ink)" strokeWidth={0.8} />
                    {fw > 0 && (
                      <rect x={lx + (spec.lot_width - fw) / 2} y={H - street - front - fd} width={fw} height={fd}
                        fill="none" stroke={dark ? "var(--paper)" : "var(--ink)"} strokeWidth={0.6} strokeDasharray="2 1.5" />
                    )}
                    <text x={lx + spec.lot_width / 2} y={top + 13} textAnchor="middle" fontSize={10} fontWeight={600}
                      fill={dark ? "var(--paper)" : "var(--ink)"}>{l.block}-{l.lot}</text>
                    <text x={lx + spec.lot_width / 2} y={top + 25} textAnchor="middle" fontSize={7.5}
                      fill={dark ? "var(--paper)" : "var(--ink)"}>{l.plan_name} {l.facade}/{l.swing}</text>
                  </a>
                );
              })}
            </g>
          );
        })}
      </svg>
      <figcaption className="mt-2 text-sm text-graphite">
        Phase 1 lots shaded by status (legend above), house footprints dashed at the {front}&apos; front setback. Streets and
        addresses are fictional.
      </figcaption>
    </figure>
  );
}

function LotTable({ c, plans, lots }: { c: Community; plans: Map<string, Template>; lots: SampleLot[] }) {
  const files = (key: string) => sample.files.filter((f) => f.href.includes(`/lots/${key}/`));
  const lotCost = (l: Lot) => {
    const t = l.plan_code ? plans.get(l.plan_code) : undefined;
    const f = t?.cost?.facades.find((x) => x.label === l.facade);
    if (!t || !f) return null;
    const opts = (t.cost?.options ?? []).filter((o) => (l.options ?? []).includes(o.code));
    return { low: f.low + opts.reduce((s, o) => s + o.low, 0), high: f.high + opts.reduce((s, o) => s + o.high, 0) };
  };
  return (
    <div className="mt-8 overflow-x-auto">
      <table className="w-full min-w-[56rem] text-left">
        <thead className="text-sm text-graphite">
          <tr className="border-b border-ink">
            <th className="py-2 font-normal">Lot</th>
            <th className="py-2 font-normal">Address</th>
            <th className="py-2 font-normal">Plan</th>
            <th className="py-2 font-normal">Options</th>
            <th className="py-2 font-normal">Status</th>
            <th className="py-2 font-normal">Sold</th>
            <th className="py-2 text-right font-normal">Build cost</th>
            <th className="py-2 pl-4 font-normal">Lot plan</th>
          </tr>
        </thead>
        <tbody>
          {c.lots.map((l) => {
            const key = `P${l.phase}-${l.block}-${l.lot}`;
            const s = lots.find((x) => x.key === key);
            const cost = lotCost(l);
            return (
              <tr key={key} id={`lot-${l.block}-${l.lot}`} className="scroll-mt-6 border-b border-poche/60 align-top target:bg-trace">
                <td className="condensed py-2 text-lg font-semibold">{l.block}-{l.lot}</td>
                <td className="py-2">{l.address}</td>
                <td className="py-2">
                  {l.plan_code ? <Link href={`/plans/${l.plan_code}`} className={link}>{l.plan_name}</Link> : "–"}
                  <span className="text-graphite"> {l.facade}, swing {l.swing}</span>
                </td>
                <td className="py-2 text-sm">{(l.options ?? []).map((o) => o.replace("OPT-", "").replace("PATIO-EXT", "Patio +6'").replace("FLEX-BED", "Flex to bedroom")).join(", ") || <span className="text-graphite">None</span>}</td>
                <td className="py-2">{lotStatusLabel[l.status] ?? l.status}</td>
                <td className="py-2 text-graphite">{l.sold_at ? day(l.sold_at) : "–"}</td>
                <td className="condensed py-2 text-right text-lg">{cost ? `${money(cost.low)}–${money(cost.high)}` : "–"}</td>
                <td className="py-2 pl-4 text-sm">
                  <span className="flex flex-col">
                    {s?.plot_plan && <a href={s.plot_plan} target="_blank" rel="noreferrer" className={link}>Plot plan</a>}
                    {files(key).map((f) => (
                      <a key={f.href} href={f.href} download className={link}>
                        {f.name.endsWith(".dxf") ? "Drawing (DXF)" : f.name.includes("permit") ? "Permit set (PDF)" : "Plot plan (PDF)"}
                      </a>
                    ))}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
