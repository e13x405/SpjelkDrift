// Fanene øverst i hvert område. De vanlige står fremme; de avanserte ligger under «Mer». Står man på en
// «Mer»-side, vises den som en fane også, så man ser hvor man er.
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { Fane, Omrade } from "../navigasjon";

export function Faner({ omrade, aktiv }: { omrade: Omrade; aktiv: Fane }) {
  const [apen, setApen] = useState(false);
  const boks = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!apen) return;
    const lukk = (e: MouseEvent) => !boks.current?.contains(e.target as Node) && setApen(false);
    document.addEventListener("mousedown", lukk);
    return () => document.removeEventListener("mousedown", lukk);
  }, [apen]);

  if (omrade.faner.length < 2) return null;
  const fremme = omrade.faner.filter((f) => !f.mer || f === aktiv);
  const mer = omrade.faner.filter((f) => f.mer && f !== aktiv);

  return (
    <nav aria-label={omrade.navn} className="-mt-1 mb-5 flex flex-wrap items-center gap-1 border-b border-line">
      {fremme.map((f) => (
        <Link
          key={f.til}
          to={f.til}
          className={
            "-mb-px flex min-h-12 items-center border-b-2 px-3 text-[15px] " +
            (f === aktiv ? "border-text font-medium text-text" : "border-transparent text-muted hover:text-text")
          }
        >
          {f.navn}
        </Link>
      ))}
      {mer.length > 0 && (
        <div ref={boks} className="relative">
          <button
            onClick={() => setApen((v) => !v)}
            aria-expanded={apen}
            className="flex min-h-12 items-center gap-1 px-3 text-[15px] text-muted hover:text-text"
          >
            Mer
            <span aria-hidden>▾</span>
          </button>
          {apen && (
            <div className="absolute left-0 z-20 mt-1 flex min-w-56 flex-col rounded-card border border-line bg-surface shadow-card p-1">
              {mer.map((f) => (
                <Link key={f.til} to={f.til} onClick={() => setApen(false)} className="flex min-h-12 items-center rounded-control px-3 hover:bg-raised">
                  {f.navn}
                </Link>
              ))}
            </div>
          )}
        </div>
      )}
    </nav>
  );
}
