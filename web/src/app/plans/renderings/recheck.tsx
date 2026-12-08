"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { recheck } from "./actions";

/** Runs the drawing check again, e.g. after the facade was redrawn to match the rendering. */
export function Recheck({ id }: { id: string }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; message?: string }>({ busy: false });
  return (
    <p className="mt-1 text-sm">
      <button type="button" disabled={state.busy} className="underline decoration-npblue decoration-2 underline-offset-4 disabled:text-graphite"
        onClick={async () => { setState({ busy: true }); const r = await recheck(id); setState({ busy: false, message: r.message }); router.refresh(); }}>
        {state.busy ? "Checking…" : "Check again"}
      </button>
      {state.message && <span className="ml-2 text-graphite" role="status">{state.message}</span>}
    </p>
  );
}
