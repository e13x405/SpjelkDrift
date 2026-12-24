// Tre små tegninger som viser hva en strek kan være. Vises til det første er på ruta.
import type { ReactNode } from "react";

const strek = { fill: "none", strokeWidth: 5, strokeLinecap: "round", strokeLinejoin: "round", pathLength: 1 } as const;

function Bilde({ tekst, children }: { tekst: string; children: ReactNode }) {
  return (
    <li className="flex flex-1 flex-col items-center gap-1 text-center text-sm font-medium">
      <svg viewBox="0 0 80 48" aria-hidden className="h-12 w-20">{children}</svg>
      {tekst}
    </li>
  );
}

export function Eksempler() {
  return (
    <div className="gli-opp w-full max-w-md rounded-card border border-line bg-bg px-3 pt-3 pb-4">
      <p className="mb-2 text-center font-semibold">Tegn ruta rett på kartet</p>
      <ul className="flex gap-1">
        <Bilde tekst="Langs en vei">
          <path d="M6 38C24 36 30 14 74 10" className="fill-none stroke-raised" strokeWidth={14} strokeLinecap="round" />
          <path d="M6 38C24 36 30 14 74 10" className="tegner-seg stroke-ok" {...strek} />
        </Bilde>
        <Bilde tekst="Gjennom steder">
          <path d="M12 34C24 8 36 12 42 24S62 40 70 14" className="tegner-seg stroke-action" {...strek} />
          {[[14, 30], [42, 24], [69, 16]].map(([x, y]) => (
            <g key={x}>
              <circle cx={x} cy={y} r={5} className="fill-bg stroke-muted" strokeWidth={2.5} />
              <circle cx={x} cy={y} r={7} className="kommer-med fill-action stroke-bg" strokeWidth={2} />
            </g>
          ))}
        </Bilde>
        <Bilde tekst="Trykk på en plass">
          <path d="M12 8H68V40H34V30H12Z" className="fill-none stroke-muted" strokeWidth={2} />
          <path d="M12 8H68V40H34V30H12Z M46 16V24H58V16Z" fillRule="evenodd" className="kommer-med fill-action/30 stroke-action" strokeWidth={3} strokeLinejoin="round" />
          <circle cx={28} cy={19} r={5} className="fill-action stroke-bg" strokeWidth={2} />
        </Bilde>
      </ul>
    </div>
  );
}
