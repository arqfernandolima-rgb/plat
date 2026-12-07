const stages = [
  {
    name: "Template library",
    detail: "Released plans in one ACC project, with metadata, facades and AI renderings for search.",
  },
  {
    name: "Community models",
    detail: "Architects copy a template into a community project in AutoCAD; lineage is kept.",
  },
  {
    name: "Lot plans",
    detail: "A sold lot gets its own plan set, tied to an ACC Location for RFIs, photos and punch lists.",
  },
];

function LotGrid() {
  const lots = Array.from({ length: 12 }, (_, i) => i);
  return (
    <svg viewBox="0 0 240 96" className="h-24 w-60 text-foreground/40" aria-hidden="true">
      <rect x="1" y="1" width="238" height="94" fill="none" stroke="currentColor" strokeWidth="1.5" />
      <line x1="1" y1="48" x2="239" y2="48" stroke="currentColor" strokeWidth="6" strokeOpacity="0.15" />
      {lots.map((i) => {
        const col = i % 6;
        const row = Math.floor(i / 6);
        const x = 1 + col * 39.66;
        const y = row === 0 ? 1 : 51;
        const sold = i === 2 || i === 7 || i === 9;
        return (
          <rect
            key={i}
            x={x + 3}
            y={y + 3}
            width={33.66}
            height={38}
            fill={sold ? "currentColor" : "none"}
            fillOpacity={sold ? 0.25 : 0}
            stroke="currentColor"
            strokeWidth="1"
          />
        );
      })}
    </svg>
  );
}

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-12 px-6 py-20">
      <header className="flex flex-col gap-6">
        <LotGrid />
        <div className="flex flex-col gap-3">
          <h1 className="text-5xl font-semibold tracking-tight">Plat</h1>
          <p className="max-w-xl text-lg text-foreground/70">
            A plan library for production homebuilders: templates in Autodesk Forma, searchable
            metadata, and AutoCAD tools that carry every plan from template to community to lot.
          </p>
        </div>
      </header>

      <section className="grid gap-4 sm:grid-cols-3">
        {stages.map((s, i) => (
          <div key={s.name} className="rounded-lg border border-foreground/15 p-4">
            <p className="font-mono text-xs text-foreground/50">0{i + 1}</p>
            <h2 className="mt-1 font-medium">{s.name}</h2>
            <p className="mt-2 text-sm text-foreground/65">{s.detail}</p>
          </div>
        ))}
      </section>

      <p className="font-mono text-xs text-foreground/50">
        Status: Phase 0 (platform spikes). The app is not wired to ACC yet.
      </p>
    </main>
  );
}
