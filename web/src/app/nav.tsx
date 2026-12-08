"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

const LINKS = [
  { href: "/", label: "Home", match: (p: string) => p === "/" },
  { href: "/plans", label: "Plan Library", match: (p: string) => p.startsWith("/plans") },
  { href: "/communities", label: "Communities", match: (p: string) => p.startsWith("/communities") },
];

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
