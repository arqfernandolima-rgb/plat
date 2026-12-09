import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { readSession } from "@/lib/aps/session";
import {
  type Community, type Lot, type Template, assetsFor, costRange, day, formaUrl, getApprovedRenderings, getCommunities,
  getCommunity, getCommunityHealth, getForma, getLibrary, inForma, inProgress, lotStatusLabel, moneyRange, sf,
} from "@/lib/library";
import { HealthPanel, syncedLabel } from "../../health";
import { link, LOT_SHADES, LotBar, LotMeter } from "../../ui";
import { PictureButton } from "../picture-button";
import { BuildButtons } from "./build-panel";
import { type SellModel, SellLots } from "./sell";

export const maxDuration = 300; // selling a lot files it in Forma and Forma Build; connecting to Build sets up every lot

export async function generateStaticParams() {
  return (await getCommunities()).map((c) => ({ slug: c.slug }));
}

export async function generateMetadata({ params }: PageProps<"/communities/[slug]">): Promise<Metadata> {
  const c = await getCommunity((await params).slug);
  return { title: c ? c.name : "Community not found" };
}

export default async function CommunityPage({ params }: PageProps<"/communities/[slug]">) {
  const c = await getCommunity((await params).slug);
  if (!c) notFound();
  const [{ templates }, renderings, library, health] = await Promise.all([
    getLibrary(), getApprovedRenderings(), getForma(), getCommunityHealth(c.slug),
  ]);
  const plans = new Map(templates.map((t) => [t.plan_code, t]));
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

      {live && health && (
        <section className="mt-12" aria-labelledby="health">
          <h2 id="health" className="condensed flex flex-wrap items-baseline justify-between gap-x-4 border-b border-ink pb-2 text-2xl font-semibold">
            <span>Community health</span>
            <span className="text-sm font-normal text-graphite">{syncedLabel(health)}</span>
          </h2>
          <div className="mt-5"><HealthPanel h={health} /></div>
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-t border-poche pt-3">
            <Suspense fallback={null}><BuildControls slug={c.slug} connected={Boolean(c.build?.connected)} /></Suspense>
            <a href={`/cards/community/${c.slug}`} target="_blank" rel="noreferrer" className={`text-sm ${link}`}>The card for Forma Insights</a>
          </div>
        </section>
      )}

      {c.lots.length > 0 && (
        <section className="mt-12" aria-labelledby="lots">
          <h2 id="lots" className="condensed border-b border-ink pb-2 text-2xl font-semibold">
            Lots <span className="font-normal text-graphite">{c.lots.length} sold</span>
          </h2>
          <div className="mt-4 max-w-xl"><LotBar c={c} /></div>
          <LotTable lots={c.lots} />
        </section>
      )}

      {live && (c.open_lots ?? []).length > 0 && (
        <Suspense fallback={<SellLots slug={c.slug} lots={c.open_lots ?? []} models={sellModels(c, plans, renderings)} signedIn={false} inForma={live} />}>
          <Sell c={c} plans={plans} renderings={renderings} live={live} />
        </Suspense>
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
            const order = featuredFirst(t?.facades ?? [], m.featured_facade);
            const rendering = order.map((f) => renderings[m.plan_code]?.[f.label]).find(Boolean);
            const pic = t ? order.map((f) => assetsFor(t).elevations[f.label]).find(Boolean) : undefined;
            const cost = t ? costRange(t) : null;
            // Models copied by the onboarding wizard record the plan library file version they came from; older ones the revision.
            const byFile = Boolean(m.from_file) && m.library_version != null;
            const behind = byFile ? m.source_version < m.library_version! : adopted && t && m.source_version < m.template_revision;
            // Every card opens Forma: the community's model folder, else the template in the plan library project.
            const own = m.folder_url ?? m.forma_url;
            const href = own ?? library[m.plan_code]?.folder?.url ?? null;
            const card = (
              <>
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
              </>
            );
            return (
              <li key={m.plan_code}>
                {href ? <a href={href} target="_blank" rel="noreferrer" className="group block">{card}</a> : <div>{card}</div>}
                <p className="text-graphite">{m.beds} beds, {sf(m.heated_sf)} sf{cost ? `, ${moneyRange(cost)}` : ""}</p>
                <p className="text-sm text-graphite">
                  {adopted ? `Adopted ${day(m.adopted)} from ${byFile ? `library file version ${m.source_version}` : `revision ${m.source_version}`}${m.lots ? `, ${m.lots} lots` : ""}`
                    : m.collection ? `${m.collection} collection` : ""}
                  {behind && <span className="ml-2 bg-npblue px-1.5 py-0.5 text-ink">Template revised</span>}
                </p>
                {href && <p className="text-sm text-graphite">{own ? "Opens the model in Forma" : "Opens the template in Plat - Plan Library"}</p>}
              </li>
            );
          })}
        </ul>
      </section>
    </main>
  );
}

async function BuildControls({ slug, connected }: { slug: string; connected: boolean }) {
  const session = await readSession();
  return <BuildButtons slug={slug} connected={connected} signedIn={Boolean(session)} />;
}

async function Sell({ c, plans, renderings, live }: {
  c: Community; plans: Map<string, Template>; renderings: Record<string, Record<string, string>>; live: boolean;
}) {
  const session = await readSession();
  return <SellLots slug={c.slug} lots={c.open_lots ?? []} models={sellModels(c, plans, renderings)} signedIn={Boolean(session)} inForma={live} />;
}

/** The community's models as the sell form needs them: facades with their style and picture, options, lot width. */
function sellModels(c: Community, plans: Map<string, Template>, renderings: Record<string, Record<string, string>>): SellModel[] {
  return c.models.map((m) => {
    const t = plans.get(m.plan_code);
    return {
      plan_code: m.plan_code, plan_name: m.plan_name, beds: m.beds, heated_sf: m.heated_sf,
      min_lot_width: m.min_lot_width ?? t?.min_lot_width_ft ?? null,
      facades: (t?.facades ?? []).map((f) => ({
        label: f.label, style: f.style,
        img: renderings[m.plan_code]?.[f.label] ?? (t ? assetsFor(t).elevations[f.label]?.src ?? null : null),
      })),
      options: m.options ?? (t?.options ?? []).map((o) => ({ code: o.code, label: o.label })),
    };
  });
}

function Cell({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-b border-poche p-4 last:border-b-0 sm:border-r sm:[&:nth-child(2n)]:border-r-0 lg:border-b-0 lg:[&:nth-child(2n)]:border-r lg:last:border-r-0">
      <dt className="text-sm text-graphite">{label}</dt>
      <dd className="mt-1">{children}</dd>
    </div>
  );
}

const fileLabel = (name: string) =>
  name.endsWith(".dxf") ? "Drawing" : name.includes("plot-plan") ? "Plot plan" : name.includes("permit-set") ? "Permit set" : name;
const optionLabel = (o: string) => o.replace("OPT-", "").replace("PATIO-EXT", "Patio +6'").replace("FLEX-BED", "Flex to bedroom");
const cell = "px-3 py-3 align-top first:pl-0 last:pr-0";

/** One row per lot; everything links to Forma: the lot folder, the model it is built from and the lot's files. */
function LotTable({ lots }: { lots: Lot[] }) {
  return (
    <div className="mt-8 overflow-x-auto">
      <table className="w-full min-w-[60rem] table-fixed text-left">
        <colgroup>
          <col className="w-[6%]" /><col className="w-[20%]" /><col className="w-[15%]" /><col className="w-[13%]" />
          <col className="w-[15%]" /><col className="w-[10%]" /><col className="w-[21%]" />
        </colgroup>
        <thead className="text-sm text-graphite">
          <tr className="border-b border-ink">
            {["Lot", "Address", "Plan", "Options", "Status", "Sold", "Files in Forma"].map((h) => (
              <th key={h} scope="col" className={`${cell} py-2 font-normal`}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {lots.map((l) => {
            const files = [...(l.files ?? [])].filter((f) => f.url)
              .sort((a, b) => ["Drawing", "Plot plan", "Permit set"].indexOf(fileLabel(a.name)) - ["Drawing", "Plot plan", "Permit set"].indexOf(fileLabel(b.name)));
            return (
              <tr key={`${l.phase}-${l.block}-${l.lot}`} className="border-b border-poche/60">
                <td className={`${cell} font-semibold`}>
                  {l.folder_url ? <a href={l.folder_url} target="_blank" rel="noreferrer" className={link}>{l.block}-{l.lot}</a> : `${l.block}-${l.lot}`}
                </td>
                <td className={cell}>{l.address ?? "–"}</td>
                <td className={cell}>
                  {l.model_url ? <a href={l.model_url} target="_blank" rel="noreferrer" className={link}>{l.plan_name}</a> : l.plan_name ?? "–"}
                  {l.facade && <span className="block text-sm text-graphite">Facade {l.facade}, swing {l.swing}</span>}
                </td>
                <td className={cell}>{(l.options ?? []).map(optionLabel).join(", ") || <span className="text-graphite">None</span>}</td>
                <td className={cell}>
                  <span className="inline-flex items-center gap-2">
                    <span className={`inline-block h-3 w-3 shrink-0 border border-ink ${LOT_SHADES[l.status] ?? "bg-paper"}`} aria-hidden />
                    {lotStatusLabel[l.status] ?? l.status}
                  </span>
                  {(l.asset_id || l.issues_open || l.rfis_open) ? (
                    <span className="block text-sm text-graphite">
                      {[l.asset_id ? "In Forma Build" : null, l.issues_open ? `${l.issues_open} issue${l.issues_open === 1 ? "" : "s"}` : null,
                        l.rfis_open ? `${l.rfis_open} RFI${l.rfis_open === 1 ? "" : "s"}` : null].filter(Boolean).join(", ")}
                    </span>
                  ) : null}
                  {l.behind && <span className="mt-1 inline-block bg-npblue px-1.5 py-0.5 text-xs">Model revised since</span>}
                </td>
                <td className={`${cell} text-graphite`}>{l.sold_at ? day(l.sold_at) : "–"}</td>
                <td className={cell}>
                  {files.length ? (
                    <span className="flex flex-wrap gap-x-3 gap-y-1">
                      {files.map((f) => <a key={f.name} href={f.url!} target="_blank" rel="noreferrer" className={link}>{fileLabel(f.name)}</a>)}
                    </span>
                  ) : <span className="text-graphite">Not linked yet</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** The model's facades with the one the community features first. */
function featuredFirst<F extends { label: string }>(facades: F[], featured?: string | null): F[] {
  return featured ? [...facades].sort((a, b) => Number(b.label === featured) - Number(a.label === featured)) : facades;
}
