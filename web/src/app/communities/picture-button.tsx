"use client";

import { useState, useTransition } from "react";
import { newPicture } from "./new/actions";

/** Paints a new made-up picture of a community in Forma; the page refreshes with it when it's stored. */
export function PictureButton({ slug, has }: { slug: string; has: boolean }) {
  const [pending, start] = useTransition();
  const [message, setMessage] = useState("");
  return (
    <span className="flex flex-wrap items-center gap-3">
      <button type="button" disabled={pending}
        onClick={() => start(async () => {
          setMessage("");
          const r = await newPicture(slug);
          if (!r.ok) setMessage(r.message);
        })}
        className="h-9 border border-ink px-3 text-sm hover:bg-trace disabled:border-poche disabled:text-graphite">
        {pending ? "Painting, about 20 seconds" : has ? "Paint a new picture" : "Paint a picture"}
      </button>
      {message && <span role="alert" className="text-sm">{message}</span>}
    </span>
  );
}
