// Punktene på et sted: små, runde merker rett på punktet, som i appen. Gult er noe å passe på, blått er der snøen
// skal. Det som er hentet fra Vegvesenet og ikke sett over, er bare en liten prikk.
import { kartmerke, MERKE_FLATE, MERKE_STR, MERKER } from "@spjelkdrift/theme";
import { useEffect, useState } from "react";
import { punktTekst, type PunktType, type StedPunkt } from "../lib/stedsinfo";
import { useKart } from "./Kart";
import { Markor } from "./Markor";

export function PunktIkon({ kind, str = 26 }: { kind: PunktType; str?: number }) {
  const [bunn, tegn] = kind === "snoplass" ? [kartmerke.sno, kartmerke.paaSno] : [kartmerke.varsel, kartmerke.paaVarsel];
  const m = MERKER[kind];
  return (
    <svg width={str} height={str} viewBox={MERKE_FLATE} aria-hidden className="shrink-0">
      <circle cx={12} cy={12} r={11} fill={bunn} stroke={tegn} strokeWidth={1.5} />
      {m.fyll && <path d={m.fyll} fill={tegn} />}
      {m.strek && <path d={m.strek} fill="none" stroke={tegn} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" />}
    </svg>
  );
}

/** Prikken for det som er hentet fra Vegvesenet og ikke sett over. */
export function PunktPrikk({ kind }: { kind: PunktType }) {
  return (
    <svg width={MERKE_STR.dempet + 2} height={MERKE_STR.dempet + 2} viewBox="0 0 12 12" aria-hidden className="shrink-0">
      <circle cx={6} cy={6} r={5} fill={kind === "kum" ? kartmerke.dempet : kartmerke.varsel} stroke={kartmerke.paaDempet} strokeWidth={1.5} />
    </svg>
  );
}

/** Lenger ute ville kummene fra Vegvesenet dekket kartet. */
const KUM_ZOOM = 15.5;

export function StedMerker({
  punkter,
  valgt,
  onVelg,
  onFlytt,
  kanFlytte = () => true,
}: {
  punkter: StedPunkt[];
  valgt?: string | null;
  onVelg?: (id: string) => void;
  onFlytt?: (p: StedPunkt, lon: number, lat: number) => void;
  kanFlytte?: (p: StedPunkt) => boolean;
}) {
  const kart = useKart();
  const [visKummer, setVisKummer] = useState(false);
  useEffect(() => {
    if (!kart) return;
    const les = () => setVisKummer(kart.getZoom() >= KUM_ZOOM);
    les();
    kart.on("zoomend", les);
    return () => {
      kart.off("zoomend", les);
    };
  }, [kart]);

  return punkter.map((p) => {
    const erValgt = valgt === p.id;
    if (!p.confirmed && p.kind === "kum" && !visKummer && !erValgt) return null;
    const tekst = [punktTekst(p), !p.confirmed && "fra Vegvesenet, ikke bekreftet"].filter(Boolean).join(", ");
    return (
      <Markor
        // Å bekrefte et punkt gjør at det kan dras, og da trenger kartet en ny markør.
        key={`${p.id}-${p.confirmed}`}
        lon={p.lon}
        lat={p.lat}
        onKlikk={onVelg && (() => onVelg(p.id))}
        onFlytt={onFlytt && p.confirmed && kanFlytte(p) ? (lon, lat) => onFlytt(p, lon, lat) : undefined}
      >
        <span title={tekst} className={"grid place-items-center " + (p.confirmed ? "size-10" : "size-6")}>
          <span className={"grid place-items-center rounded-full " + (erValgt ? "p-1 ring-2 ring-text" : "")}>
            {p.confirmed ? <PunktIkon kind={p.kind} str={MERKE_STR.vanlig} /> : <PunktPrikk kind={p.kind} />}
          </span>
        </span>
      </Markor>
    );
  });
}
