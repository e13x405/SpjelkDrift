// Det som skjer i kartet mens man bygger ruta: pekeren, forslaget til neste strek, rammen, og punktene man drar i.
import * as maplibregl from "maplibre-gl";
import type { Feature, FeatureCollection, Position } from "geojson";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { GeoJsonLag, useKart } from "../../../kart/Kart";
import { klikkbareStedLag, rutetegnerLag } from "../../../kart/lag";
import type { Veinett } from "../../../kart/veinett";
import { arealM2, avstandM, lengdeM, visAreal, visMeter } from "../../../lib/geo";
import type { Sted } from "../../../lib/typer";
import { delStrekk, flyttAnker, midtdelt, sammen, strekk, utenAnker, type Anker, type Veisteg } from "./plan";
import type { Nett } from "./useVeinett";
import { rettHjorne } from "./vinkel";

export type Verktoy = "sted" | "vei" | "omrade";

/** Så mange piksler fra en vei fester streken seg, og høyst så mange meter når kartet er zoomet ut. */
const FEST_PX = 24;
const FEST_M = 60;
/** Så nær det første eller siste punktet må man trykke for å gjøre ferdig. */
const LUKK_PX = 14;

const finPeker = () => window.matchMedia("(pointer: fine)").matches;
const meterPerPx = (kart: maplibregl.Map, lat: number) => (78_271.5 * Math.cos((lat * Math.PI) / 180)) / 2 ** kart.getZoom();
const pxMellom = (kart: maplibregl.Map, a: Position, b: Position) => {
  const [p, q] = [kart.project([a[0], a[1]]), kart.project([b[0], b[1]])];
  return Math.hypot(p.x - q.x, p.y - q.y);
};
export const festeM = (kart: maplibregl.Map, p: Position) => Math.min(FEST_M, FEST_PX * meterPerPx(kart, p[1]));

const f = (del: string, geometry: Feature["geometry"]): Feature => ({ type: "Feature", properties: { del }, geometry });
const linje = (coordinates: Position[]) => ({ type: "LineString" as const, coordinates });

interface Peker {
  x: number;
  y: number;
  p: Position;
  /** Shift holdes nede: ingen festing. */
  fri: boolean;
  sted: string | null;
}

export function Kartflate({
  verktoy,
  ramme,
  stille,
  nett,
  veier,
  strek,
  setStrek,
  hjorner,
  setHjorner,
  fra,
  sted,
  nummer,
  nesteNr,
  onSted,
  onTomt,
  onFerdig,
  onRamme,
}: {
  verktoy: Verktoy;
  /** Neste drag lager en ramme i stedet for å flytte kartet. */
  ramme: boolean;
  /** Et skjema er åpent, så trykk i kartet gjør ingenting. */
  stille: boolean;
  nett: Nett;
  veier: Veinett;
  strek: Anker[];
  setStrek: (s: Anker[]) => void;
  hjorner: Position[];
  setHjorner: (h: Position[]) => void;
  /** Der ruta er kommet til. Neste sted får en strek herfra. */
  fra: Position | null;
  sted: (id: string) => Sted | undefined;
  nummer: ReadonlyMap<string, number>;
  nesteNr: number;
  onSted: (id: string) => void;
  onTomt: (p: Position) => void;
  onFerdig: () => void;
  onRamme: (ring: Position[]) => void;
}) {
  const kart = useKart();
  const [peker, setPeker] = useState<Peker | null>(null);
  const [boks, setBoks] = useState<{ x0: number; y0: number; x1: number; y1: number } | null>(null);

  // Hva et trykk på dette punktet gjør. Brukes både av pekeren og av selve trykket, så de alltid er enige.
  const tolk = (k: maplibregl.Map, p: Position, fri: boolean) => {
    if (verktoy === "vei") {
      const sist = strek.at(-1);
      const a: Anker = { p, m: fri ? 0 : festeM(k, p) };
      const treff = a.m > 0 ? veier.naermeste(p, a.m) : null;
      const sistP = sist && ((sist.m > 0 && veier.naermeste(sist.p, sist.m)?.p) || sist.p);
      return { slag: "vei" as const, a, treff, ferdig: strek.length >= 2 && !!sistP && pxMellom(k, p, sistP) < LUKK_PX };
    }
    const lukk = hjorner.length >= 3 && (pxMellom(k, p, hjorner[0]) < LUKK_PX || pxMellom(k, p, hjorner.at(-1)!) < 6);
    const dobbelt = !lukk && hjorner.length > 0 && pxMellom(k, p, hjorner.at(-1)!) < 6;
    return { slag: "omrade" as const, lukk, dobbelt, ...(fri || lukk ? { p, rett: false } : rettHjorne(hjorner, p, 10 * meterPerPx(k, p[1]))) };
  };

  const stedVed = (k: maplibregl.Map, x: number, y: number): string | null => {
    const lag = klikkbareStedLag("steder").filter((l) => k.getLayer(l));
    const treff = k.queryRenderedFeatures([[x - 7, y - 7], [x + 7, y + 7]], { layers: lag });
    // Et punkt inne på en plass går foran plassen.
    const best = treff.find((t) => t.layer.id.endsWith("-punkt")) ?? treff[0];
    return typeof best?.properties.id === "string" ? best.properties.id : null;
  };

  const siste = useRef({ klikk: (_: maplibregl.MapMouseEvent) => {}, flytt: (_: maplibregl.MapMouseEvent) => {}, ned: (_: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => {} });
  const nettopp = useRef(0);
  siste.current = {
    klikk(e) {
      if (stille || !kart || Date.now() - nettopp.current < 250) return;
      const p = [e.lngLat.lng, e.lngLat.lat];
      if (ramme) return;
      if (verktoy === "sted") {
        const id = stedVed(kart, e.point.x, e.point.y);
        return id ? onSted(id) : onTomt(p);
      }
      const t = tolk(kart, p, e.originalEvent.shiftKey);
      if (t.slag === "vei") {
        if (t.ferdig) return onFerdig();
        // Det andre trykket i et dobbelttrykk på startpunktet skal ikke lage et strekk på null meter.
        if (strek.length === 1 && pxMellom(kart, p, strek[0].p) < 6) return;
        nett.hent([...(strek.length ? [strek.at(-1)!.p] : []), p]);
        return setStrek([...strek, t.a]);
      }
      if (t.lukk) return onFerdig();
      if (!t.dobbelt) setHjorner([...hjorner, t.p]);
    },
    flytt(e) {
      if (!kart || stille || !finPeker()) return;
      const p = [e.lngLat.lng, e.lngLat.lat];
      if (verktoy === "vei") nett.hent([...(strek.length ? [strek.at(-1)!.p] : []), p]);
      setPeker({ x: e.point.x, y: e.point.y, p, fri: e.originalEvent.shiftKey, sted: verktoy === "sted" ? stedVed(kart, e.point.x, e.point.y) : null });
    },
    ned(e) {
      const shift = "shiftKey" in e.originalEvent && e.originalEvent.shiftKey;
      if (!kart || stille || verktoy === "omrade" || !(ramme || shift)) return;
      if ("touches" in e.originalEvent && e.originalEvent.touches.length > 1) return;
      const start = e.point;
      let slutt = e.point;
      const flate = kart.getCanvasContainer().getBoundingClientRect();
      e.preventDefault();
      const dra = (ev: PointerEvent) => {
        slutt = new maplibregl.Point(ev.clientX - flate.left, ev.clientY - flate.top);
        setPeker(null);
        setBoks({ x0: Math.min(start.x, slutt.x), y0: Math.min(start.y, slutt.y), x1: Math.max(start.x, slutt.x), y1: Math.max(start.y, slutt.y) });
      };
      const slipp = () => {
        window.removeEventListener("pointermove", dra);
        window.removeEventListener("pointerup", slipp);
        window.removeEventListener("pointercancel", slipp);
        setBoks(null);
        if (Math.abs(slutt.x - start.x) < 12 || Math.abs(slutt.y - start.y) < 12) return;
        nettopp.current = Date.now();
        onRamme(
          [[start.x, start.y], [slutt.x, start.y], [slutt.x, slutt.y], [start.x, slutt.y]].map(([x, y]) => {
            const g = kart.unproject([x, y]);
            return [g.lng, g.lat];
          }),
        );
      };
      window.addEventListener("pointermove", dra);
      window.addEventListener("pointerup", slipp);
      window.addEventListener("pointercancel", slipp);
    },
  };

  useEffect(() => {
    if (!kart) return;
    // Shift + dra er rammen vår, ikke zoom.
    kart.boxZoom.disable();
    let venter = 0;
    let siste_e: maplibregl.MapMouseEvent | null = null;
    const klikk = (e: maplibregl.MapMouseEvent) => siste.current.klikk(e);
    const ned = (e: maplibregl.MapMouseEvent | maplibregl.MapTouchEvent) => siste.current.ned(e);
    const flytt = (e: maplibregl.MapMouseEvent) => {
      siste_e = e;
      venter ||= requestAnimationFrame(() => {
        venter = 0;
        if (siste_e) siste.current.flytt(siste_e);
      });
    };
    const ut = () => {
      siste_e = null;
      setPeker(null);
    };
    kart.on("click", klikk);
    kart.on("mousemove", flytt);
    kart.on("mouseout", ut);
    kart.on("mousedown", ned);
    kart.on("touchstart", ned);
    return () => {
      cancelAnimationFrame(venter);
      kart.off("click", klikk);
      kart.off("mousemove", flytt);
      kart.off("mouseout", ut);
      kart.off("mousedown", ned);
      kart.off("touchstart", ned);
    };
  }, [kart]);

  // Pekeren hører til verktøyet den ble satt med.
  useEffect(() => setPeker(null), [verktoy, stille]);

  const tegnet = useMemo(
    () => strek.slice(1).map((a, i) => strekk(veier, strek[i], a).linje),
    [strek, veier, nett.versjon],
  );
  const forste = useMemo(() => (strek[0] ? ((strek[0].m > 0 && veier.naermeste(strek[0].p, strek[0].m)?.p) || strek[0].p) : null), [strek, veier, nett.versjon]);

  const t = kart && peker && verktoy !== "sted" ? tolk(kart, peker.p, peker.fri) : null;
  const over = peker?.sted ? sted(peker.sted) : undefined;
  const overNr = peker?.sted ? nummer.get(peker.sted) : undefined;

  const ut: Feature[] = [];
  let merke: string | null = null;
  if (verktoy === "vei") {
    if (tegnet.length) ut.push(f("strek", linje(sammen(tegnet))));
    if (t?.slag === "vei") {
      const neste = strek.length && !t.ferdig ? strekk(veier, strek.at(-1)!, t.a).linje : null;
      if (neste) ut.push(f("neste", linje(neste)));
      if (!t.ferdig) ut.push(f("punkt", { type: "Point", coordinates: t.treff?.p ?? t.a.p }));
      merke = t.ferdig
        ? "Ferdig"
        : neste
          ? visMeter(Math.round(tegnet.reduce((n, l) => n + lengdeM(l), 0) + lengdeM(neste)))
          : nett.henter && !t.treff
            ? "Henter veiene …"
            : "Start her";
    }
    if (forste) ut.push(f("punkt", { type: "Point", coordinates: forste }));
    for (const l of tegnet) ut.push(f("punkt", { type: "Point", coordinates: l[l.length - 1] }));
  } else if (verktoy === "omrade") {
    const medPeker = t?.slag === "omrade" && !t.lukk ? [...hjorner, t.p] : hjorner;
    if (medPeker.length >= 3) ut.push(f("flate", { type: "Polygon", coordinates: [[...medPeker, medPeker[0]]] }));
    const lukket = t?.slag === "omrade" && t.lukk;
    if (hjorner.length >= 2) ut.push(f("strek", linje(lukket || stille ? [...hjorner, hjorner[0]] : hjorner)));
    if (t?.slag === "omrade") {
      if (hjorner.length && !t.lukk) ut.push(f("neste", linje([hjorner.at(-1)!, t.p])));
      if (!t.lukk) ut.push(f("punkt", { type: "Point", coordinates: t.p }));
      merke = t.lukk
        ? `Lukk · ${visAreal(arealM2(hjorner))}`
        : hjorner.length
          ? `${visMeter(Math.round(avstandM(hjorner.at(-1)!, t.p)))}${t.rett ? " · rett hjørne" : ""}`
          : "Første hjørne";
    }
    hjorner.forEach((p, i) => ut.push(f(i === 0 && hjorner.length >= 3 ? "forste" : "punkt", { type: "Point", coordinates: p })));
  } else if (over) {
    const p = over.lon != null && over.lat != null ? [over.lon, over.lat] : null;
    if (fra && p && !overNr) ut.push(f("neste", linje([fra, p])));
    merke = overNr ? `${over.name} · nr. ${overNr}` : `${over.name} · blir nr. ${nesteNr}`;
  }
  const data: FeatureCollection = { type: "FeatureCollection", features: ut };

  useEffect(() => {
    if (kart) kart.getCanvas().style.cursor = stille ? "" : ramme || verktoy !== "sted" ? "crosshair" : over ? "pointer" : "default";
  }, [kart, stille, ramme, verktoy, !!over]);

  return (
    <>
      <GeoJsonLag id="rt" data={data} lag={rutetegnerLag()} />
      {peker && merke && !boks && !ramme && (
        <div
          aria-hidden
          className="tall pointer-events-none absolute top-0 left-0 z-10 rounded-control bg-text px-2.5 py-1 text-sm font-medium whitespace-nowrap text-bg"
          style={{ transform: `translate(${peker.x + 16}px, ${peker.y + 16}px)`, transition: "none" }}
        >
          {merke}
        </div>
      )}
      {boks && (
        <div
          aria-hidden
          className="pointer-events-none absolute z-10 rounded-control border-2 border-action bg-action/15"
          style={{ left: boks.x0, top: boks.y0, width: boks.x1 - boks.x0, height: boks.y1 - boks.y0 }}
        />
      )}
    </>
  );
}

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
      title={liten ? "Dra for å legge veien om" : rest.onSlett ? "Dra for å flytte. Dobbelttrykk for å fjerne." : "Dra for å flytte"}
      className={"grid cursor-grab place-items-center active:cursor-grabbing " + (liten ? "size-8 pointer-coarse:size-12" : "size-10 pointer-coarse:size-12")}
    >
      <span className={"rounded-full border-action bg-bg " + (liten ? "size-3 border-2" : "size-5 border-4")} />
    </span>,
    el.current,
  );
}
