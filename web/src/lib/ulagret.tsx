// Spør før man går fra et skjema med endringer som ikke er lagret.
import { useBlocker } from "@tanstack/react-router";
import { useEffect, useRef } from "react";
import { SecondaryButton } from "../ui";

/**
 * `endret` sier om skjemaet har ulagrede endringer. Kall `slipp()` rett før du
 * navigerer bort etter en vellykket lagring, ellers spør vi likevel.
 */
export function useUlagret(endret: boolean, hva = "endringer") {
  const fri = useRef(false);
  const endretRef = useRef(endret);
  endretRef.current = endret;
  const blokker = () => endretRef.current && !fri.current;
  const b = useBlocker({ shouldBlockFn: blokker, enableBeforeUnload: blokker, withResolver: true });

  const dialog =
    b.status === "blocked" ? <Forkast hva={hva} bli={b.reset} forkast={b.proceed} /> : null;
  return { slipp: () => (fri.current = true), dialog };
}

function Forkast({ hva, bli, forkast }: { hva: string; bli: () => void; forkast: () => void }) {
  useEffect(() => {
    const tast = (e: KeyboardEvent) => e.key === "Escape" && bli();
    window.addEventListener("keydown", tast);
    return () => window.removeEventListener("keydown", tast);
  }, [bli]);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={bli}>
      <div
        role="alertdialog"
        aria-labelledby="ulagret-tittel"
        className="w-full max-w-sm space-y-4 rounded-card border border-line bg-surface p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 id="ulagret-tittel" className="text-lg font-bold">
          Forkaste {hva}?
        </h2>
        <p className="text-muted">Du har {hva} som ikke er lagret. Går du videre, blir de borte.</p>
        <div className="flex flex-wrap justify-end gap-2">
          <button
            type="button"
            onClick={forkast}
            className="inline-flex min-h-12 items-center rounded-control px-4 font-semibold text-crit hover:bg-crit-bg"
          >
            Forkast
          </button>
          <SecondaryButton autoFocus onClick={bli}>
            Bli her
          </SecondaryButton>
        </div>
      </div>
    </div>
  );
}
