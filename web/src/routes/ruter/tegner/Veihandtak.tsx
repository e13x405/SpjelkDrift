// Punktene man drar i for å legge en valgt vei om. Streken følger veiene mens man drar.
import * as maplibregl from "maplibre-gl";
import type { Position } from "geojson";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useKart } from "../../../kart/Kart";
import type { Veinett } from "../../../kart/veinett";
import { delStrekk, flyttAnker, midtdelt, utenAnker, type Anker, type Veisteg } from "./plan";

/** Så mange piksler fra en vei fester punktet seg, og høyst så mange meter når kartet er zoomet ut. */
const FEST_PX = 24;
const FEST_M = 60;

export const meterPerPx = (kart: maplibregl.Map, lat: number) => (78_271.5 * Math.cos((lat * Math.PI) / 180)) / 2 ** kart.getZoom();
const festeM = (kart: maplibregl.Map, p: Position) => Math.min(FEST_M, FEST_PX * meterPerPx(kart, p[1]));

/** Punktene på en vei som er valgt. Dra i et stort punkt for å flytte det, eller i et lite for å legge veien om. */
export function Veihandtak({ steg, veier, onEndre }: { steg: Veisteg; veier: Veinett; onEndre: (v: Veisteg, samle: string) => void }) {
  const kart = useKart();
  // Mens man drar, står håndtakene slik de var da man begynte.
  const [grunnlag, setGrunnlag] = useState<Veisteg | null>(null);
  const nr = useRef(0);
  if (!kart) return null;
  const v = grunnlag ?? steg;
  const feste = (p: Position): Anker => {
    const m = festeM(kart, p);
    return { p: veier.naermeste(p, m)?.p ?? p, m };
  };
  const start = () => {
    nr.current++;
    setGrunnlag(steg);
  };
  const slutt = () => setGrunnlag(null);
  return (
    <>
      {v.deler.map((d, i) => (
        <Handtak
          key={`m${i}`}
          liten
          pos={midtdelt(d).p}
          onStart={start}
          onDra={(p) => onEndre(flyttAnker(veier, delStrekk(v, i), i + 1, feste(p)), `dra${nr.current}`)}
          onSlutt={slutt}
        />
      ))}
      {v.anker.map((a, i) => (
        <Handtak
          key={`a${i}`}
          pos={i === 0 ? v.deler[0][0] : (v.deler[i - 1].at(-1) ?? a.p)}
          onStart={start}
          onDra={(p) => onEndre(flyttAnker(veier, v, i, feste(p)), `dra${nr.current}`)}
          onSlutt={slutt}
          onSlett={v.anker.length > 2 ? () => onEndre(utenAnker(veier, steg, i), `slett${++nr.current}`) : undefined}
        />
      ))}
    </>
  );
}

function Handtak({
  pos,
  liten = false,
  ...rest
}: {
  pos: Position;
  liten?: boolean;
  onStart: () => void;
  onDra: (p: Position) => void;
  onSlutt: () => void;
  onSlett?: () => void;
}) {
  const kart = useKart();
  const el = useRef<HTMLDivElement>(document.createElement("div"));
  const markor = useRef<maplibregl.Marker | null>(null);
  const cb = useRef(rest);
  cb.current = rest;

  useEffect(() => {
    if (!kart) return;
    const e = el.current;
    // De store punktene ligger over de små, så det er de man får tak i når de står tett.
    e.style.zIndex = liten ? "1" : "2";
    const m = new maplibregl.Marker({ element: e, draggable: true, anchor: "center" }).setLngLat([pos[0], pos[1]]).addTo(kart);
    const her = () => [m.getLngLat().lng, m.getLngLat().lat];
    m.on("dragstart", () => cb.current.onStart());
    m.on("drag", () => cb.current.onDra(her()));
    m.on("dragend", () => cb.current.onSlutt());
    const stopp = (ev: Event) => ev.stopPropagation();
    const slett = (ev: Event) => {
      ev.stopPropagation();
      cb.current.onSlett?.();
    };
    e.addEventListener("click", stopp);
    e.addEventListener("dblclick", slett);
    markor.current = m;
    return () => {
      e.removeEventListener("click", stopp);
      e.removeEventListener("dblclick", slett);
      m.remove();
    };
  }, [kart]);

  useEffect(() => {
    markor.current?.setLngLat([pos[0], pos[1]]);
  }, [pos[0], pos[1]]);

  return createPortal(
    <span
      data-handtak
      title={liten ? "Dra for å legge veien om" : rest.onSlett ? "Dra for å flytte. Dobbelttrykk for å fjerne." : "Dra for å flytte"}
      className={"grid cursor-grab place-items-center active:cursor-grabbing " + (liten ? "size-8 pointer-coarse:size-12" : "size-10 pointer-coarse:size-12")}
    >
      <span className={"rounded-full border-action bg-bg " + (liten ? "size-3 border-2" : "size-5 border-4")} />
    </span>,
    el.current,
  );
}
