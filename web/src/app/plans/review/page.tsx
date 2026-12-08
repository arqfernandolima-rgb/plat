import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Suspense } from "react";
import { type Template, assetsFor, getLibrary, keeps, openIssues, statusLabel } from "@/lib/library";
import { link, Score } from "../../ui";
import { DecideForm } from "./decide";

export const metadata: Metadata = { title: "Needs review" };

const RULE: Record<string, string> = {
  "DUP-CANDIDATE": "Possible duplicate", GAPS: "Gaps", INCOMPLETE: "Incomplete", "ELEV-LOOKALIKE": "Look-alike exterior",
};

export default function ReviewPage() {
  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 pb-24 pt-6 sm:px-6">
      <Link href="/plans" className={`text-sm text-graphite ${link}`}>Plan Library</Link>
      <h1 className="condensed mt-4 text-5xl font-semibold tracking-tight">Needs review</h1>
      <p className="mt-3 max-w-2xl text-lg text-graphite">
        Plans the library audit flagged: possible duplicates of another plan, and plans missing drawings, standards or
        metadata. Each one waits for a decision: complete it, keep both, merge, or retire it.
      </p>
      <Suspense fallback={<p className="mt-8 text-graphite">Loading the review list.</p>}>
        <Queue />
      </Suspense>
    </main>
  );
}

async function Queue() {
  const { templates } = await getLibrary();
  const byCode = new Map(templates.map((t) => [t.plan_code, t]));
  const items = templates
    .map((t) => ({ t, issues: openIssues(t) }))
    .filter((x) => x.issues.length)
    .sort((a, b) => (a.t.health?.score ?? 0) - (b.t.health?.score ?? 0) || a.t.plan_name.localeCompare(b.t.plan_name));
  const dupPlans = items.filter((x) => x.issues.some((f) => f.rule === "DUP-CANDIDATE")).length;
  if (!items.length) {
    return <p className="mt-10 text-lg">Nothing waits for a decision. The next audit runs when plans change.</p>;
  }
  return (
    <>
      <p className="condensed mt-8 border-b border-ink pb-2 text-xl font-semibold">
        {items.length} plans <span className="font-normal text-graphite">{dupPlans} with a possible duplicate, {items.length - dupPlans} incomplete only</span>
      </p>
      <ul>
        {items.map(({ t, issues }) => <Item key={t.id} t={t} issues={issues} byCode={byCode} />)}
      </ul>
    </>
  );
}

function Item({ t, issues, byCode }: { t: Template; issues: ReturnType<typeof openIssues>; byCode: Map<string, Template> }) {
  const assets = assetsFor(t.plan_code);
  const pic = t.facades.map((f) => assets.elevations[f.label]).find(Boolean);
  const others = issues.filter((f) => f.rule === "DUP-CANDIDATE" && f.details.other_code && byCode.has(f.details.other_code))
    .map((f) => ({ code: f.details.other_code!, name: f.details.other_name ?? f.details.other_code!,
                   keepThis: keeps(t, byCode.get(f.details.other_code!)!) }));
  const incomplete = issues.some((f) => f.rule === "GAPS" || f.rule === "INCOMPLETE");
  const used = t.usage?.length ?? 0;
  return (
    <li className="grid gap-x-8 gap-y-4 border-b border-poche py-8 lg:grid-cols-[14rem_minmax(0,1fr)_24rem]">
      <Link href={`/plans/${t.plan_code}`} className="block self-start border border-poche bg-paper p-1 hover:border-ink">
        {pic ? <Image src={pic.src} width={pic.w} height={pic.h} alt={`${t.plan_name} front elevation`} className="h-auto w-full" />
          : <span className="block py-10 text-center text-sm text-graphite">No elevation</span>}
      </Link>
      <div className="min-w-0">
        <h2 className="condensed text-3xl font-semibold tracking-tight">
          <Link href={`/plans/${t.plan_code}`} className="hover:underline hover:decoration-npblue hover:decoration-4 hover:underline-offset-4">{t.plan_name}</Link>{" "}
          <span className="text-xl font-normal text-graphite">{t.plan_code}, {t.division.name}{t.legacy ? ", legacy import" : ""}</span>
        </h2>
        <p className="mt-1 flex flex-wrap items-center gap-x-5 gap-y-1 text-graphite">
          <Score health={t.health} />
          <span>{statusLabel[t.status]}</span>
          <span>{used ? `Built in ${used} ${used === 1 ? "community" : "communities"}` : "Not used in any community"}</span>
        </p>
        <ul className="mt-4 space-y-2">
          {issues.map((f, i) => (
            <li key={i} className="grid grid-cols-[9.5rem_1fr] gap-3">
              <span className={`text-sm ${f.severity === "fail" ? "font-semibold" : "text-graphite"}`}>{RULE[f.rule] ?? f.rule}</span>
              <span>
                {f.rule === "DUP-CANDIDATE" && f.details.other_code ? (
                  <>
                    Same base plan as{" "}
                    <Link href={`/plans/${f.details.other_code}`} className={link}>{f.details.other_name} {f.details.other_code}</Link>
                    {" "}({f.details.other_division}): floor plan {Math.round((f.details.parts?.plan ?? 0) * 100)}% the same,
                    exterior {Math.round((f.details.parts?.exterior ?? 0) * 100)}%.
                    {(() => {
                      const o = byCode.get(f.details.other_code!);
                      return o ? <span className="text-graphite"> {o.plan_name} scores {o.health?.score ?? "–"} and is built in {o.usage?.length ?? 0} communities.</span> : null;
                    })()}
                  </>
                ) : f.message.replace(/^Completeness \d+ of 100: /, "Missing: ")}
              </span>
            </li>
          ))}
        </ul>
        {used === 0 && incomplete && <p className="mt-3 text-sm text-graphite">Unused and incomplete: a retire candidate.</p>}
      </div>
      <div>
        <h3 className="condensed text-lg font-semibold">Decision</h3>
        <DecideForm plan={t.plan_code} name={t.plan_name} others={others} canComplete={incomplete} />
      </div>
    </li>
  );
}
