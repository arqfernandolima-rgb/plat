"use client";

import { useActionState } from "react";
import { decideRendering, type DecideRenderingState } from "./actions";

/** Approve or reject one rendering, with an optional note. */
export function RenderingDecision({ id }: { id: string }) {
  const [state, action, pending] = useActionState<DecideRenderingState, FormData>(decideRendering, null);
  if (state?.ok) return <p className="mt-2 border-l-4 border-ink bg-trace px-4 py-3" role="status">{state.message}</p>;
  return (
    <form action={action} className="mt-2">
      <input type="hidden" name="id" value={id} />
      <label className="flex flex-col gap-1 text-sm text-graphite">
        Note (optional)
        <input name="note" maxLength={300} className="h-10 border border-ink bg-paper px-3 text-ink" placeholder="What to change, for the record" />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="submit" name="decision" value="approve" disabled={pending}
          className="h-10 bg-ink px-5 font-medium text-paper hover:bg-graphite disabled:bg-poche">Approve</button>
        <button type="submit" name="decision" value="reject" disabled={pending}
          className="h-10 border border-ink px-5 font-medium hover:bg-trace disabled:text-poche">Reject</button>
        {state && !state.ok && <p className="text-sm font-semibold" role="alert">{state.message}</p>}
      </div>
    </form>
  );
}
