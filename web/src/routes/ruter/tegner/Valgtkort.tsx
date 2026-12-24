// Kortet for det som er valgt i kartet: navnet, og det man kan gjøre med akkurat det.
import { Link } from "@tanstack/react-router";
import { useLayoutEffect, useRef } from "react";
import { Ikon } from "../../../ikoner";
import { arealM2, visAreal, visMeter } from "../../../lib/geo";
import { stedTyper, stedTypeNavn } from "../../../lib/tekst";
import type { Sted } from "../../../lib/typer";
import { TextButton } from "../../../ui";
import { Velger, type Valg } from "../../../Velger";
import { erOmradeGeo, sammen, veiMeter, type Steg } from "./plan";

export function Valgtkort({
  steg: s,
  sted,
  nr,
  sist,
  forst,
  kunder,
  onEndre,
  onFlytt,
  onEtter,
  onTaUt,
  onLukk,
}: {
  steg: Steg;
  sted: Sted | undefined;
  nr: number | undefined;
  sist: boolean;
  forst: boolean;
  kunder: Valg[];
  onEndre: (s: Steg, samle?: string) => void;
  onFlytt: (d: -1 | 1) => void;
  onEtter: () => void;
  onTaUt: () => void;
  onLukk: () => void;
}) {
  // Kommer det et navneforslag mens feltet er åpent, merkes det, så det bare er å skrive over.
  const felt = useRef<HTMLInputElement>(null);
  const skrev = useRef(false);
  const navn = s.type === "sted" ? "" : s.navn;
  useLayoutEffect(() => {
    if (!skrev.current && document.activeElement === felt.current) felt.current?.select();
  }, [navn]);
  const mal =
    s.type === "vei"
      ? [visMeter(Math.round(veiMeter(s.geometry))), s.geometry.type === "MultiLineString" ? "trykk på en vei for å ta den ut" : "dra i punktene for å legge den om"]
      : s.type === "nytt"
        ? [s.geometry.type === "Polygon" && visAreal(arealM2(s.geometry.coordinates[0].slice(0, -1))), "dra for å justere"]
        : [sted && stedTypeNavn(sted.kind), sted?.address];
  return (
    <section
      aria-label="Valgt i kartet"
      className="gli-opp pointer-events-auto max-h-[60vh] w-full max-w-md space-y-2 overflow-y-auto rounded-card border border-line bg-bg p-2"
      onKeyDown={(e) => {
        if ((e.key !== "Enter" && e.key !== "Escape") || e.defaultPrevented || !(e.target as Element).matches("[data-navn]")) return;
        e.preventDefault();
        onLukk();
      }}
    >
      <div className="flex items-center gap-2 pl-2">
        {nr && <span className="tall grid size-8 shrink-0 place-items-center rounded-full bg-action font-semibold text-on-action">{nr}</span>}
        <div className="min-w-0 flex-1">
          {s.type === "sted" ? (
            <p className="truncate px-2 text-lg font-semibold">{sted?.name}</p>
          ) : (
            <input
              ref={felt}
              data-navn
              // Skriv navnet med en gang når man har tastatur. På telefon ville tastaturet dekket kartet.
              autoFocus={s.type === "nytt" && window.matchMedia("(pointer: fine)").matches}
              onFocus={(e) => e.target.select()}
              aria-label="Navn"
              value={s.navn}
              placeholder={s.type === "vei" ? "Navn på veien" : "Navn på stedet"}
              onChange={(e) => {
                skrev.current = true;
                onEndre({ ...s, navn: e.target.value }, `navn${s.key}`);
              }}
              className="h-10 w-full rounded-control bg-transparent px-2 text-lg font-semibold outline-none hover:bg-surface focus:bg-surface"
            />
          )}
          <p className="tall truncate px-2 text-sm text-muted">{mal.filter(Boolean).join(" · ")}</p>
        </div>
        <button type="button" aria-label="Lukk" onClick={onLukk} className="grid size-12 shrink-0 place-items-center rounded-control text-muted hover:bg-raised">
          <Ikon navn="fjern" />
        </button>
      </div>
      {s.type === "nytt" && (
        <>
          <Valgrad etikett="Type" valg={stedTyper.map((t) => ({ id: t.verdi, navn: t.navn }))} verdi={s.slag} onVelg={(slag) => onEndre({ ...s, slag })} />
          <div className="px-2">
            <Velger etikett="Kunde" skjulEtikett plassholder="Kunde (kan vente)" valg={kunder} verdi={s.kunde} onVelg={(kunde) => onEndre({ ...s, kunde })} husk="kunde" tomValg="Ingen kunde" />
          </div>
        </>
      )}
      {s.type === "vei" && (
        <Valgrad
          etikett="Hva skal gjøres"
          valg={[{ id: "jobb", navn: "Skal brøytes" }, { id: "transport", navn: "Bare kjøring" }]}
          verdi={s.slag}
          onVelg={(slag) => onEndre({ ...s, slag })}
        />
      )}
      <div className="flex flex-wrap">
        {s.type === "vei" && s.deler.length > 0 && (
          <TextButton
            onClick={() => {
              const deler = s.deler.map((d) => d.slice().reverse()).reverse();
              onEndre({ ...s, anker: s.anker.slice().reverse(), deler, geometry: { type: "LineString", coordinates: sammen(deler) } });
            }}
          >
            Snu retningen
          </TextButton>
        )}
        {sted && (
          <Link to="/steder/$id" params={{ id: sted.id }} className="inline-flex min-h-12 items-center rounded-control px-3 font-medium text-link hover:bg-raised">
            {erOmradeGeo((sted.geometry ?? { type: "Point" }) as never) ? "Endre form og kunde" : "Åpne stedet"}
          </Link>
        )}
        {!sist && <TextButton onClick={onEtter}>Legg til etter denne</TextButton>}
        <span className="contents pointer-fine:hidden">
          {!forst && <TextButton onClick={() => onFlytt(-1)}>Flytt fram</TextButton>}
          {!sist && <TextButton onClick={() => onFlytt(1)}>Flytt bak</TextButton>}
        </span>
        <button type="button" onClick={onTaUt} className="inline-flex min-h-12 items-center rounded-control px-3 font-medium text-crit hover:bg-crit-bg">
          Ta ut
        </button>
      </div>
    </section>
  );
}

/** Noen få valg på én linje. Det valgte har en grå flate. */
export function Valgrad<T extends string>({ etikett, valg, verdi, onVelg }: { etikett: string; valg: { id: T; navn: string }[]; verdi: T; onVelg: (v: T) => void }) {
  return (
    <div role="radiogroup" aria-label={etikett} className="flex gap-1 overflow-x-auto">
      {valg.map((v) => (
        <button
          key={v.id}
          type="button"
          role="radio"
          aria-checked={v.id === verdi}
          onClick={() => onVelg(v.id)}
          className={"h-12 shrink-0 rounded-control px-3.5 text-sm whitespace-nowrap " + (v.id === verdi ? "bg-raised font-semibold" : "font-medium text-muted hover:bg-raised")}
        >
          {v.navn}
        </button>
      ))}
    </div>
  );
}
