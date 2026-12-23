// Stedene som ikke står på noen rute, med den nærmeste ruta som forslag. Ett trykk legger stedet der det gir minst omvei.
import { useEffect, useRef } from "react";
import { visMeter } from "../../lib/geo";
import { naermesteRuter, stedPunkt, type Stedkart } from "../../lib/rute";
import type { Rute, Sted } from "../../lib/typer";
import { ErrorText, SecondaryButton } from "../../ui";
import { Velger } from "../../Velger";
import { useLeggPaRute } from "../kunder/leggPaRute";
import { Tilbake } from "./RuteDetalj";

export function UtenRute({
  uten,
  ruter,
  steder,
  leder,
  apentSted,
  onSted,
  onPek,
  tilbake,
}: {
  uten: Sted[];
  ruter: Rute[];
  steder: Stedkart;
  leder: boolean;
  apentSted: string | null;
  onSted: (id: string) => void;
  /** Viser ruta som er foreslått, i kartet. */
  onPek: (ruteId: string | null) => void;
  tilbake: () => void;
}) {
  return (
    <div className="space-y-5">
      <div>
        <Tilbake onClick={tilbake} />
        <h1 className="text-2xl font-semibold tracking-tight">{uten.length ? "Ikke på noen rute" : "Alle steder står på en rute"}</h1>
        {uten.length > 0 && <p className="text-muted">Disse blir ikke kjørt før de står på en rute.</p>}
      </div>
      {uten.length > 0 && (
        <ul className="divide-y divide-line rounded-card bg-surface">
          {uten.map((s) => (
            <Rad key={s.id} sted={s} ruter={ruter} steder={steder} leder={leder} apen={apentSted === s.id} onVelg={() => onSted(s.id)} onPek={onPek} />
          ))}
        </ul>
      )}
    </div>
  );
}

function Rad({ sted: s, ruter, steder, leder, apen, onVelg, onPek }: { sted: Sted; ruter: Rute[]; steder: Stedkart; leder: boolean; apen: boolean; onVelg: () => void; onPek: (id: string | null) => void }) {
  const legg = useLeggPaRute();
  const rad = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (apen) rad.current?.scrollIntoView({ block: "nearest" });
  }, [apen]);
  const naer = naermesteRuter(ruter, stedPunkt(s), steder);
  const forst = naer[0]?.meter != null ? naer[0] : null;
  return (
    <li
      ref={rad}
      onMouseEnter={() => onPek(forst?.rute.id ?? null)}
      onMouseLeave={() => onPek(null)}
      onFocus={() => onPek(forst?.rute.id ?? null)}
      className={"first:rounded-t-card last:rounded-b-card hover:bg-raised " + (apen ? "bg-raised" : "")}
    >
      <button type="button" aria-expanded={apen} onClick={onVelg} className="block min-h-14 w-full px-4 pt-3 pb-2 text-left">
        <span className="block truncate font-semibold">{s.name}</span>
        <span className="block truncate text-sm text-muted">{[s.customer_name, s.address].filter(Boolean).join(" · ") || "Vis i kartet"}</span>
      </button>
      {leder && (
        <div className="space-y-2 px-4 pb-3">
          {forst && (
            <SecondaryButton className="w-full" disabled={legg.isPending} onClick={() => legg.mutate({ ruteId: forst.rute.id, stedId: s.id })}>
              <span className="truncate">Legg på {forst.rute.name}</span>
              <span className="tall shrink-0 font-normal text-muted">{visMeter(Math.round(forst.meter!))} unna</span>
            </SecondaryButton>
          )}
          {(apen || !forst) && (
            <Velger
              etikett={forst ? "Eller en annen rute" : "Rute"}
              plassholder="Velg rute"
              valg={naer.filter((x) => x !== forst).map(({ rute, meter }) => ({ id: rute.id, navn: rute.name, detalj: meter == null ? undefined : `${visMeter(Math.round(meter))} unna` }))}
              verdi=""
              onVelg={(id) => id && legg.mutate({ ruteId: id, stedId: s.id })}
            />
          )}
          <ErrorText>{legg.error?.message}</ErrorText>
        </div>
      )}
    </li>
  );
}
