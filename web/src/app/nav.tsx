"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Home", match: (p: string) => p === "/" },
  { href: "/plans", label: "Plan Library", match: (p: string) => p.startsWith("/plans") },
  { href: "/communities", label: "Communities", match: (p: string) => p.startsWith("/communities") },
];

/** The site header; cards made to sit inside Forma (/cards/...) show without it. */
export function SiteHeader({ children }: { children: React.ReactNode }) {
  const path = usePathname();
  if (path.startsWith("/cards/")) return null;
  return (
    <header className="border-b border-ink">
      <div className="mx-auto flex w-full max-w-7xl items-baseline gap-8 px-4 py-3 sm:px-6">{children}</div>
    </header>
  );
}

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-1 items-baseline gap-6 text-sm">
      {LINKS.map((l) => {
        const on = l.match(path);
        return (
          <Link key={l.href} href={l.href} aria-current={on ? "page" : undefined}
            className={on ? "underline decoration-npblue decoration-4 underline-offset-8" : "text-graphite hover:text-ink"}>
            {l.label}
          </Link>
        );
      })}
      <Link href="/admin" aria-current={path.startsWith("/admin") ? "page" : undefined}
        className={`ml-auto ${path.startsWith("/admin") ? "underline decoration-npblue decoration-4 underline-offset-8" : "text-graphite hover:text-ink"}`}>
        Forma setup
      </Link>
    </nav>
  );
}
