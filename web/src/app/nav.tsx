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
    <header className="site-header bg-ink text-paper">
      <div className="mx-auto flex w-full max-w-7xl flex-wrap items-center gap-x-6 gap-y-2 px-4 sm:gap-x-8 py-3 sm:px-6">{children}</div>
    </header>
  );
}

export function Nav() {
  const path = usePathname();
  return (
    <nav aria-label="Main" className="flex flex-1 flex-wrap items-baseline gap-x-4 gap-y-1 sm:gap-x-6 text-[15px]">
      {LINKS.map((l) => {
        const on = l.match(path);
        return (
          <Link key={l.href} href={l.href} aria-current={on ? "page" : undefined}
            className={on ? "underline decoration-npblue decoration-[3px] underline-offset-[6px]" : "hover:underline hover:decoration-npblue hover:decoration-[3px] hover:underline-offset-[6px]"}>
            {l.label}
          </Link>
        );
      })}
      <span className="ml-auto flex gap-x-4 sm:gap-x-6">
        {[["/how-it-works", "How it works"], ["/admin", "Forma setup"]].map(([href, label]) => {
          const on = path.startsWith(href);
          return (
            <Link key={href} href={href} aria-current={on ? "page" : undefined}
              className={on ? "underline decoration-npblue decoration-[3px] underline-offset-[6px]" : "text-[#cfcfcf] hover:text-paper"}>
              {label}
            </Link>
          );
        })}
      </span>
    </nav>
  );
}
