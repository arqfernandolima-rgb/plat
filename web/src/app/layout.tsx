import type { Metadata } from "next";
import Link from "next/link";
import "@fontsource-variable/archivo/wdth.css";
import "./globals.css";
import { Nav, SiteHeader } from "./nav";

export const metadata: Metadata = {
  title: { default: "Plat", template: "%s | Plat" },
  description: "Plan library for production homebuilders",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <SiteHeader>
          <Link href="/" className="condensed text-2xl font-bold tracking-tight">
            Plat
          </Link>
          <Nav />
        </SiteHeader>
        {children}
      </body>
    </html>
  );
}
