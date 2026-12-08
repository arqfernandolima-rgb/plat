import type { Metadata } from "next";
import Link from "next/link";
import "@fontsource-variable/archivo/wdth.css";
import "./globals.css";
import { Nav } from "./nav";

export const metadata: Metadata = {
  title: { default: "Plat", template: "%s | Plat" },
  description: "Plan library for production homebuilders",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <header className="border-b border-ink">
          <div className="mx-auto flex w-full max-w-7xl items-baseline gap-8 px-4 py-3 sm:px-6">
            <Link href="/" className="condensed text-2xl font-bold tracking-tight">
              Plat
            </Link>
            <Nav />
          </div>
        </header>
        {children}
      </body>
    </html>
  );
}
