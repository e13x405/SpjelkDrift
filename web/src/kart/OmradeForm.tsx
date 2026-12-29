// Endre et område: dra i hjørnene, legg til flere frittstående former, tegn øyer, og slett den du velger.
import type { Geometry, Position } from "geojson";
import { useMemo, useState, type ReactNode } from "react";
import { delOpp, fordel } from "./delForm";
import { DelKart, DelPanel, type Deling } from "./DelPlass";
import {
  alleDeler, antallOyer, arealAv, byttRing, delVed, erOmrade, formerAv, geometriAvFormer, medOy, ringPa, utenDel, type Del,
} from "./former";
import { GeoJsonLag, useKartKlikk } from "./Kart";
import { tegneLag } from "./lag";
import { Punktredigering } from "./Punktredigering";
import { useTegning } from "./tegning";
import { arealM2, visAreal } from "../lib/geo";
import { PrimaryButton, SecondaryButton } from "../ui";

type Tegner = "form" | "oy" | "del";
interface Delvalg {
  /** Ett kutt per par av trykk. Et kutt kan få knekk ved å dra i midten. */
  kutt: Position[][];
  /** Første punkt i et kutt som ikke er ferdig. */
  apen: Position | null;
  /** Biter som er trykket over på den andre siden. Glemmes når kuttene endres. */
  byttet: number[];
  kunde: string;
  navn: string;
  /** Kunde og navn på stedet som deles. Null: som før. */
  gammelKunde: string | null;
  gammelNavn: string | null;
}
const ingenDeling: Delvalg = { kutt: [], apen: null, byttet: [], kunde: "", navn: "", gammelKunde: null, gammelNavn: null };
interface Tilstand {
  /** Området tilstanden gjelder. Byttes området, er ingenting valgt. */
  nokkel: string | null;
  tegner: Tegner | null;
  valgt: Del | null;
}

/** «1 240 m² · 2 former · 1 øy», til lista. */
export function omradeTekst(g: Geometry): string {
  const former = formerAv(g);
  const oyer = antallOyer(former);
  return [
    visAreal(arealAv(g)),
    former.length > 1 && `${former.length} former`,
    oyer > 0 && `${oyer} ${oyer === 1 ? "øy" : "øyer"}`,
  ].filter(Boolean).join(" · ");
}

/** `omrade` er området som endres nå, eller null. */
export function useOmradeForm(omrade: { key: string; geometry: Geometry; navn?: string } | null, onEndre: (g: Geometry) => void) {
  const tegn = useTegning({ type: "Polygon", coordinates: [[]] });
  const [tilstand, setTilstand] = useState<Tilstand>({ nokkel: null, tegner: null, valgt: null });
  const aktiv = omrade && erOmrade(omrade.geometry) ? omrade : null;
  const former = useMemo(() => (aktiv ? formerAv(aktiv.geometry) : []), [aktiv?.geometry]);
  const gjelder = aktiv !== null && tilstand.nokkel === aktiv.key;
  const tegner = gjelder ? tilstand.tegner : null;
  const valgtRing = gjelder ? ringPa(former, tilstand.valgt) : undefined;
  const valgt = valgtRing ? tilstand.valgt : null;

  const [delvalg, setDelvalg] = useState<Delvalg>(ingenDeling);
  const ny = tegn.omradePunkter;
  const oppdelt = useMemo(() => (tegner === "del" && aktiv ? delOpp(aktiv.geometry, delvalg.kutt) : null), [tegner, aktiv?.geometry, delvalg.kutt]);
  const erNy = useMemo(() => (oppdelt?.forslag ?? []).map((n, i) => n !== delvalg.byttet.includes(i)), [oppdelt, delvalg.byttet]);
  const deler = useMemo(() => (oppdelt && aktiv ? fordel(aktiv.geometry, oppdelt.biter, erNy) : null), [oppdelt, erNy]);
  const nyttKutt = (kutt: Position[][], apen: Position | null = null) => setDelvalg((d) => ({ ...d, kutt, apen, byttet: [] }));
  // Mens plassen deles, er trykk og Angre kuttene og ikke hjørnene i en ny form.
  const delTegning = {
    ...tegn,
    klikk: (p: Position) => (delvalg.apen ? nyttKutt([...delvalg.kutt, [delvalg.apen, p]]) : setDelvalg((d) => ({ ...d, apen: p }))),
    angre: () => (delvalg.apen ? setDelvalg((d) => ({ ...d, apen: null })) : nyttKutt(delvalg.kutt.slice(0, -1))),
    tom: !delvalg.apen && delvalg.kutt.length === 0,
  };
  const medNy = useMemo(() => {
    if (ny.length < 3 || !tegner || tegner === "del") return null;
    return tegner === "form" ? [...former, [ny]] : medOy(former, ny);
  }, [ny, tegner, former]);

  function velg(del: Del | null) {
    // Den eneste formen kan ikke slettes her. Da tar man bort stedet i stedet.
    const kan = del && (del.ring > 0 || former.length > 1);
    setTilstand({ nokkel: aktiv?.key ?? null, tegner: null, valgt: kan ? del : null });
  }
  /** `nokkel` gis når området nettopp er lagt til og ikke er valgt ennå. */
  function start(hva: Tegner, nokkel = aktiv?.key ?? null) {
    tegn.nullstill();
    setDelvalg(ingenDeling);
    setTilstand({ nokkel, tegner: hva, valgt: null });
  }
  function avbryt() {
    tegn.nullstill();
    velg(null);
  }
  function ferdig() {
    if (!medNy) return;
    onEndre(geometriAvFormer(medNy));
    avbryt();
  }
  function slettValgt() {
    if (!valgt) return;
    onEndre(geometriAvFormer(utenDel(former, valgt)));
    velg(null);
  }

  return {
    aktiv: aktiv !== null, former, tegn: tegner === "del" ? delTegning : tegn, tegner, valgt, valgtRing, velg, start, avbryt, ferdig, slettValgt,
    kanFerdig: medNy !== null,
    deling: {
      deler, erNy, kunde: delvalg.kunde, navn: delvalg.navn, gammelKunde: delvalg.gammelKunde, gammelNavn: delvalg.gammelNavn,
      biter: oppdelt?.biter ?? [], streker: oppdelt?.streker ?? [], kutt: delvalg.kutt, apen: delvalg.apen,
      settKutt: nyttKutt,
      /** Navnet på stedet som deles. */
      sted: omrade?.navn ?? "",
      bytt: (i: number) => setDelvalg((d) => ({ ...d, byttet: d.byttet.includes(i) ? d.byttet.filter((x) => x !== i) : [...d.byttet, i] })),
      byttAlle: () => setDelvalg((d) => ({ ...d, byttet: (oppdelt?.biter ?? []).map((_, i) => i).filter((i) => !d.byttet.includes(i)) })),
      sett: (v: Partial<Pick<Delvalg, "kunde" | "navn" | "gammelKunde" | "gammelNavn">>) => setDelvalg((d) => ({ ...d, ...v })),
    },
    /** Øya er tegnet ferdig, men ligger utenfor området. */
    utenfor: tegner === "oy" && ny.length >= 3 && !medNy,
    endre: (f: Position[][][]) => onEndre(geometriAvFormer(f)),
    /** Tastene mens et område endres. Gir true når tasten er brukt. */
    tast(key: string): boolean {
      if (key === "Escape" && (tegner || valgt)) avbryt();
      else if (key === "Enter" && tegner) ferdig();
      else if ((key === "Delete" || key === "Backspace") && valgt) slettValgt();
      else return false;
      return true;
    },
  };
}
export type OmradeForm = ReturnType<typeof useOmradeForm>;

/** Det som ligger i kartet: håndtakene, det som er valgt, og det som tegnes. */
export function OmradeFormKart({ form: o }: { form: OmradeForm }) {
  const deler = alleDeler(o.former);
  const valgtGeo = useMemo(
    () => ({
      type: "FeatureCollection" as const,
      features: o.valgtRing
        ? [{ type: "Feature" as const, properties: { del: "form" }, geometry: { type: "Polygon" as const, coordinates: [[...o.valgtRing, o.valgtRing[0]]] } }]
        : [],
    }),
    [o.valgtRing],
  );
  if (!o.aktiv) return null;
  return (
    <>
      <KartTrykk onTrykk={(p) => (o.tegner ? o.tegn.klikk(p) : o.velg(delVed(o.former, p)))} />
      {o.tegner !== "del" && <GeoJsonLag id="omradeform" data={o.tegner ? o.tegn.visning : valgtGeo} lag={tegneLag()} />}
      {o.tegner === "del" ? (
        <DelKart form={o} />
      ) : o.tegner
        ? o.tegn.antall > 0 && (
            <Punktredigering ringer={[o.tegn.omradePunkter]} lukket={o.tegn.antall >= 3} onEndre={(r) => o.tegn.settOmrade(r[0])} />
          )
        : (
            <Punktredigering
              ringer={deler.map((d) => o.former[d.form][d.ring])}
              lukket
              onVelg={(i) => o.velg(deler[i])}
              onEndre={(r) => {
                const i = r.findIndex((ring, j) => ring !== o.former[deler[j].form][deler[j].ring]);
                if (i >= 0) o.endre(byttRing(o.former, deler[i], r[i]));
              }}
            />
          )}
    </>
  );
}

function KartTrykk({ onTrykk }: { onTrykk: (p: Position) => void }) {
  useKartKlikk((e) => onTrykk([e.lngLat.lng, e.lngLat.lat]));
  return null;
}

/**
 * `children` er det som skal fylles ut om området, og `knapper` det som avslutter. De er borte mens en form tegnes.
 * `deling` gis for et lagret sted, som da kan deles i to.
 */
export function OmradeFormPanel({ form: o, tittel = "Endre formen", onAngre, deling, children, knapper }: { form: OmradeForm; tittel?: string; onAngre?: () => void; deling?: Deling; children?: ReactNode; knapper?: ReactNode }) {
  const oyer = antallOyer(o.former);
  if (o.tegner === "del") return deling ? <DelPanel form={o} deling={deling} /> : null;
  if (o.tegner) {
    const oy = o.tegner === "oy";
    return (
      <div className="space-y-2 rounded-control border border-line p-3">
        <div className="font-semibold">{oy ? "Tegner øy" : "Tegner en form til"}</div>
        <p className="text-sm text-muted">
          {o.utenfor
            ? "Øya ligger utenfor området. Dra hjørnene inn på en av formene."
            : o.tegn.antall < 3
              ? oy
                ? "Trykk i kartet rundt kanten av øya inne i området (minst tre hjørner). Det blir ikke brøyteområde der."
                : "Trykk i kartet rundt kantene på neste flate (minst tre hjørner). Den kan ligge for seg selv, og hører til samme område."
              : "Dra i hjørnene om noe ikke passer, og trykk Ferdig."}
        </p>
        <div className="grid grid-cols-3 gap-2">
          <SecondaryButton onClick={o.tegn.angre} disabled={o.tegn.tom}>
            Angre
          </SecondaryButton>
          <SecondaryButton onClick={o.avbryt}>Avbryt</SecondaryButton>
          <PrimaryButton type="button" onClick={o.ferdig} disabled={!o.kanFerdig}>
            Ferdig
          </PrimaryButton>
        </div>
      </div>
    );
  }
  const hva = o.valgt?.ring === 0 ? "formen" : "øya";
  return (
    <div className="space-y-2">
      <div className="flex min-h-12 items-center justify-between gap-3">
        <div className="font-semibold">{tittel}</div>
        {onAngre && (
          <button type="button" onClick={onAngre} title="Ctrl+Z" className="min-h-12 rounded-control px-3 text-sm font-semibold text-link hover:bg-raised">
            Angre
          </button>
        )}
      </div>
      {children}
      {o.valgt && o.valgtRing ? (
        <div className="flex items-center justify-between gap-3 rounded-control border border-line p-3">
          <div>
            <div className="font-semibold">{o.valgt.ring === 0 ? "Form" : "Øy"} valgt</div>
            <div className="tall text-sm text-muted">{visAreal(arealM2(o.valgtRing))}</div>
          </div>
          <SecondaryButton onClick={o.slettValgt}>Slett {hva}</SecondaryButton>
        </div>
      ) : (
        <p className="text-sm text-muted">
          {(oyer > 0 || o.former.length > 1) &&
            `Trykk på en ${o.former.length > 1 ? (oyer > 0 ? "form eller øy" : "form") : "øy"} i kartet for å velge den, så kan du slette den. `}
          Dra i punktene for å flytte dem. Trykk på de små prikkene for å sette inn et nytt punkt. Dobbeltklikk et punkt for å fjerne det.
        </p>
      )}
      <div className="grid grid-cols-2 gap-2">
        <SecondaryButton onClick={() => o.start("form")}>Tegn en form til</SecondaryButton>
        <SecondaryButton onClick={() => o.start("oy")}>Tegn øy</SecondaryButton>
      </div>
      {deling && (
        <SecondaryButton className="w-full" onClick={() => o.start("del")}>
          Del plassen mellom to kunder
        </SecondaryButton>
      )}
      {oyer > 1 && (
        <SecondaryButton onClick={() => (o.endre(o.former.map((f) => f.slice(0, 1))), o.velg(null))}>Fjern alle øyer ({oyer})</SecondaryButton>
      )}
      {knapper}
    </div>
  );
}
