"use client";

import { useActionState, useState } from "react";
import { decide, type DecideState } from "./actions";

type Other = { code: string; name: string; keepThis: boolean };

/** The review decisions for one plan. Duplicates offer keep both and merge (into whichever plan more communities use);
 * incomplete plans can be completed; any plan can be retired. */
export function DecideForm({ plan, name, others, canComplete }: { plan: string; name: string; others: Other[]; canComplete: boolean }) {
  const [state, action, pending] = useActionState<DecideState, FormData>(decide, null);
  const [choice, setChoice] = useState(canComplete ? "complete" : others.length ? "keep_both" : "retire");
  const [otherCode, setOther] = useState(others[0]?.code ?? "");
  const other = others.find((o) => o.code === otherCode);
  const keep = other && !other.keepThis ? other : { code: plan, name };
  const drop = other && !other.keepThis ? { code: plan, name } : other;
  const options: [string, string, string][] = [
    ...(canComplete ? [["complete", "Complete it", "Turn what is missing into tasks with a due date"] as [string, string, string]] : []),
    ...(other && drop ? [
      ["keep_both", "Keep both", "They are different plans; stop flagging the pair"] as [string, string, string],
      ["merge", `Merge ${drop.name} into ${keep.name}`, `${keep.name} stays; ${drop.name} is retired and its communities move to ${keep.name}`] as [string, string, string],
    ] : []),
    ["retire", `Retire ${name}`, "Out of search and suggestions; communities using it are flagged"],
  ];
  // merge is recorded on the plan that stays; the other decisions on this plan
  const subject = choice === "merge" ? keep.code : plan;
  const object = choice === "merge" ? drop?.code : choice === "keep_both" ? otherCode : "";
  if (state?.ok) return <p className="border-l-4 border-ink bg-trace px-4 py-3" role="status">{state.message}</p>;
  return (
    <form action={action} className="mt-3">
      <input type="hidden" name="plan" value={subject} />
      <input type="hidden" name="other" value={object ?? ""} />
      <fieldset>
        <legend className="sr-only">Decision for {name}</legend>
        {others.length > 1 && (
          <label className="mb-2 flex items-center gap-2 text-sm text-graphite">
            Other plan
            <select value={otherCode} onChange={(e) => setOther(e.target.value)} className="h-9 border border-ink bg-paper px-2 text-ink">
              {others.map((o) => <option key={o.code} value={o.code}>{o.name} {o.code}</option>)}
            </select>
          </label>
        )}
        <div className="grid gap-1">
          {options.map(([v, label, hint]) => (
            <label key={v} className={`flex cursor-pointer items-baseline gap-3 border px-3 py-2 ${choice === v ? "border-ink bg-trace" : "border-poche"}`}>
              <input type="radio" name="decision" value={v} checked={choice === v} onChange={() => setChoice(v)} className="accent-ink" />
              <span><span className="font-medium">{label}</span> <span className="text-sm text-graphite">{hint}</span></span>
            </label>
          ))}
        </div>
      </fieldset>
      <label className="mt-2 flex flex-col gap-1 text-sm text-graphite">
        Note (optional)
        <input name="note" maxLength={500} className="h-10 border border-ink bg-paper px-3 text-ink" placeholder="Why, for the record" />
      </label>
      <div className="mt-3 flex flex-wrap items-center gap-4">
        <button type="submit" disabled={pending} className="h-10 bg-ink px-5 font-medium text-paper hover:bg-graphite disabled:bg-poche">
          {pending ? "Recording" : "Record decision"}
        </button>
        {state && !state.ok && <p className="text-sm font-semibold" role="alert">{state.message}</p>}
      </div>
    </form>
  );
}
