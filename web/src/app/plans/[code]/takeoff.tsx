"use client";

import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { checkPlanInForma, readTakeoffBack, setUpTakeoff } from "./actions";

const quiet = "h-9 border border-ink px-3 text-sm hover:bg-trace disabled:border-poche disabled:text-graphite";

/** Set the plan up in Forma Takeoff, then read the estimator's quantities back. */
export function TakeoffButtons({ code, ready, signedIn }: { code: string; ready: boolean; signedIn: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  const go = (fn: () => Promise<{ ok: boolean; message: string }>) => start(async () => {
    setMessage("");
    const r = await fn().catch((e: Error) => ({ ok: false, message: e.message }));
    setMessage(r.message);
    router.refresh();
  });
  if (!signedIn) {
    return <a href={`/api/auth/login?next=${encodeURIComponent(`/plans/${code}#takeoff`)}`} className="text-sm underline decoration-npblue decoration-2 underline-offset-4">Sign in to use Forma Takeoff</a>;
  }
  return (
    <span className="flex flex-wrap items-center gap-3">
      {ready ? (
        <button type="button" className={quiet} disabled={pending} onClick={() => go(() => readTakeoffBack(code))}>
          {pending ? "Reading Forma Takeoff" : "Read the takeoff"}
        </button>
      ) : (
        <button type="button" className={quiet} disabled={pending} onClick={() => go(() => setUpTakeoff(code))}>
          {pending ? "Setting up" : "Set up in Forma Takeoff"}
        </button>
      )}
      {message && <span role="status" className="text-sm">{message}</span>}
    </span>
  );
}

/** Reads a new version of the plan's drawing from Forma now, instead of waiting for the webhook. */
export function CheckFormaButton({ code, signedIn }: { code: string; signedIn: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  if (!signedIn) return null;
  return (
    <div className="mt-3">
      <button type="button" className={`${quiet} w-full`} disabled={pending} onClick={() => start(async () => {
        setMessage("");
        const r = await checkPlanInForma(code).catch((e: Error) => ({ ok: false, message: e.message }));
        setMessage(r.message);
        router.refresh();
      })}>
        {pending ? "Reading Forma, up to a minute" : "Check Forma for a new version"}
      </button>
      {message && <p role="status" className="mt-2 text-sm">{message}</p>}
    </div>
  );
}
