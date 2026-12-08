"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { approvePassed } from "./actions";

/** One click to approve every rendering that passed the drawing check, for after a skim of the list. */
export function ApprovePassed({ count }: { count: number }) {
  const router = useRouter();
  const [state, setState] = useState<{ busy: boolean; message?: string }>({ busy: false });
  if (!count && !state.message) return null;
  return (
    <span className="flex items-center gap-3 text-base font-normal">
      {state.message ? <span role="status">{state.message}</span> : (
        <button type="button" disabled={state.busy}
          onClick={async () => { setState({ busy: true }); const r = await approvePassed(); setState({ busy: false, message: r.message }); router.refresh(); }}
          className="h-9 bg-ink px-4 text-paper hover:bg-graphite disabled:bg-poche">
          {state.busy ? "Approving…" : `Approve the ${count} that passed the check`}
        </button>
      )}
    </span>
  );
}
