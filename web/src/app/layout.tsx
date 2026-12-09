import type { Metadata, Viewport } from "next";
import Link from "next/link";
import "@fontsource-variable/ibm-plex-sans";
import "./globals.css";
import { PlatMark } from "./brand";
import { Nav, SiteHeader } from "./nav";

export const metadata: Metadata = {
  title: { default: "Plat", template: "%s | Plat" },
  description: "Plan library for production homebuilders",
};

export const viewport: Viewport = { themeColor: "#000000" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="flex min-h-full flex-col">
        <SiteHeader>
          <Link href="/" className="flex items-center gap-2.5 text-2xl font-bold tracking-tight">
            <PlatMark size={26} onDark />
            Plat
          </Link>
          <Nav />
        </SiteHeader>
        {children}
      </body>
    </html>
  );
}
