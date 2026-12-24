// Bilen i kartet: sirkel med initialene og brøyteskjæret foran, i retningen den kjører.
import { kartmerke } from "@spjelkdrift/theme";
import { initialer } from "../Profilbilde";

const ringFarge = { ok: "border-bg", warn: "border-warn", crit: "border-crit" } as const;

/** Skjæret foran sirkelen, i enheter der 1 er én piksel fra midten av bilen. */
const SKJAER = "M-14 -20L0 -32L14 -20";
const SKJAER_VALGT = "M-14 -24L0 -36L14 -24";

export function Bilmerke({ navn, retning, tone = "ok", valgt = false, ekstra }: { navn: string; retning: number | null; tone?: keyof typeof ringFarge; valgt?: boolean; ekstra?: string | null }) {
  // Kjører bilen sørover, står skjæret under sirkelen. Da flyttes navnet over.
  const sorover = retning != null && retning > 90 && retning < 270;
  return (
    // Bare sirkelen teller når markøren plasseres, så den står midt på bilen. Navnet henger under.
    <div className="relative">
      {retning != null && (
        <svg aria-hidden="true" viewBox="-40 -40 80 80" className="pointer-events-none absolute top-1/2 left-1/2 size-20 -translate-1/2" fill="none" strokeLinecap="round" strokeLinejoin="round">
          <g transform={`rotate(${Math.round(retning)})`}>
            <path d={valgt ? SKJAER_VALGT : SKJAER} stroke={kartmerke.dempet} strokeWidth="10" />
            <path d={valgt ? SKJAER_VALGT : SKJAER} className="stroke-on-action" strokeWidth="5.5" />
          </g>
        </svg>
      )}
      <span className={"relative grid place-items-center rounded-full border-[3px] bg-action font-semibold text-on-action " + ringFarge[tone] + (valgt ? " size-12" : " size-10 text-sm")}>
        {initialer(navn)}
      </span>
      <span className={"absolute left-1/2 -translate-x-1/2 rounded-full bg-bg px-2 py-0.5 text-xs font-semibold whitespace-nowrap text-text " + (sorover ? "bottom-full mb-1" : "top-full mt-1")}>
        {navn.split(" ")[0]}
        {ekstra && ` · ${ekstra}`}
      </span>
    </div>
  );
}
