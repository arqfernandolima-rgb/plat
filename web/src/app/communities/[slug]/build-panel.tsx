"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { connectToBuild, refreshFromBuild } from "./actions";

const quiet = "h-9 border border-ink px-3 text-sm hover:bg-trace disabled:border-poche disabled:text-graphite";

/** Connect the community to Forma Build once, then read home stages, issues and RFIs back on demand. */
export function BuildButtons({ slug, connected, signedIn }: { slug: string; connected: boolean; signedIn: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  const [doing, setDoing] = useState("");
  const go = (what: string, fn: () => Promise<{ ok: boolean; message: string }>) => start(async () => {
    setMessage(""); setDoing(what);
    const r = await fn().catch((e: Error) => ({ ok: false, message: e.message }));
    setMessage(r.message); setDoing("");
    router.refresh();
  });
  if (!signedIn) {
    return <a href={`/api/auth/login?next=${encodeURIComponent(`/communities/${slug}`)}`} className="text-sm underline decoration-npblue decoration-2 underline-offset-4">Sign in to read Forma Build</a>;
  }
  return (
    <span className="flex flex-wrap items-center gap-3">
      {!connected && (
        <button type="button" disabled={pending} className={quiet} onClick={() => go("connect", () => connectToBuild(slug))}>
          {doing === "connect" ? "Connecting, about a minute" : "Connect to Forma Build"}
        </button>
      )}
      <button type="button" disabled={pending} className={quiet} onClick={() => go("refresh", () => refreshFromBuild(slug))}>
        {doing === "refresh" ? "Reading Forma Build" : "Refresh from Forma Build"}
      </button>
      {message && <span role="status" className="text-sm">{message}</span>}
    </span>
  );
}
