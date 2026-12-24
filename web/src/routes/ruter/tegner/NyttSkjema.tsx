// Kortet som kommer når et nytt sted eller område er satt i kartet. Navnet er foreslått fra adressen, så Enter er nok.
import type { Geometry, Position } from "geojson";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { adresseVed } from "../../../kart/Adressesok";
import { arealM2, midtpunkt, visAreal } from "../../../lib/geo";
import { stedTyper } from "../../../lib/tekst";
import type { StedType } from "../../../lib/typer";
import { PrimaryButton, SecondaryButton } from "../../../ui";
import { Velger, type Valg } from "../../../Velger";

export interface Utkast {
  key: string;
  geometry: Geometry;
}

export function NyttSkjema({
  utkast,
  areal,
  kunder,
  onLag,
  onAvbryt,
}: {
  utkast: Utkast;
  /** Hjørnene når det er et område. De kan dras mens kortet er åpent. */
  areal: Position[] | null;
  kunder: Valg[];
  onLag: (n: { navn: string; slag: StedType; kunde: string; adresse: string | null }) => void;
  onAvbryt: () => void;
}) {
  const [navn, setNavn] = useState("");
  const [adresse, setAdresse] = useState<string | null>(null);
  const [slag, setSlag] = useState<StedType>(areal ? "parkering" : "privat");
  const [kunde, setKunde] = useState("");
  const [foreslatt, setForeslatt] = useState(false);
  const rort = useRef(false);
  const felt = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let borte = false;
    void adresseVed(midtpunkt(utkast.geometry)!).then((a) => {
      if (borte || !a) return;
      setAdresse(a.adresse);
      if (rort.current) return;
      setNavn(a.adresse);
      setForeslatt(true);
    });
    return () => {
      borte = true;
    };
  }, []);

  // Forslaget er merket, så det bare er å skrive over.
  useLayoutEffect(() => {
    if (foreslatt && document.activeElement === felt.current) felt.current?.select();
  }, [foreslatt]);

  return (
    <form
      aria-label={areal ? "Nytt område" : "Nytt sted"}
      className="w-full max-w-lg space-y-3 rounded-card border border-line bg-bg p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (navn.trim()) onLag({ navn: navn.trim(), slag, kunde, adresse });
      }}
      onKeyDown={(e) => {
        if (e.key !== "Escape" || e.defaultPrevented) return;
        e.preventDefault();
        onAvbryt();
      }}
    >
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-lg font-semibold whitespace-nowrap">{areal ? "Nytt område" : "Nytt sted"}</h2>
        <span className="tall text-sm text-muted">{areal ? `${visAreal(arealM2(areal))} · dra i hjørnene` : "Dra i merket for å flytte"}</span>
      </div>
      <input
        ref={felt}
        autoFocus
        aria-label="Navn"
        value={navn}
        onChange={(e) => {
          rort.current = true;
          setNavn(e.target.value);
        }}
        placeholder={areal ? "Navn, f.eks. Parkeringen ved Coop" : "Navn, f.eks. Furuveien 12"}
        className="h-12 w-full rounded-control border border-line bg-bg px-4 font-semibold outline-none placeholder:font-normal placeholder:text-muted focus:border-text"
      />
      <div role="radiogroup" aria-label="Type" className="flex gap-1 overflow-x-auto">
        {stedTyper.map((t) => (
          <button
            key={t.verdi}
            type="button"
            role="radio"
            aria-checked={slag === t.verdi}
            onClick={() => setSlag(t.verdi)}
            className={"h-12 shrink-0 rounded-control px-3 text-sm " + (slag === t.verdi ? "bg-raised font-semibold" : "font-medium text-muted hover:bg-raised")}
          >
            {t.navn}
          </button>
        ))}
      </div>
      <Velger etikett="Kunde" skjulEtikett plassholder="Kunde (kan vente)" valg={kunder} verdi={kunde} onVelg={setKunde} husk="kunde" tomValg="Ingen kunde" />
      <div className="flex gap-2">
        <SecondaryButton className="h-14" onClick={onAvbryt}>Avbryt</SecondaryButton>
        <PrimaryButton type="submit" disabled={!navn.trim()}>Legg til på ruta</PrimaryButton>
      </div>
    </form>
  );
}
