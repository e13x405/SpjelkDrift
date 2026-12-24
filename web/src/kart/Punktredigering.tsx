// Dra i punktene på en tegnet vei eller et område, og sett inn nye punkter mellom de som finnes.
import * as maplibre from "maplibre-gl";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Position } from "geojson";
import { useKart } from "./Kart";

/** Et hjørnepunkt du drar rundt. Dobbeltklikk fjerner det. */
function Hjorne({ pos, onFlytt, onSlipp, onSlett, onVelg }: { pos: Position; onFlytt: (p: Position) => void; onSlipp?: (p: Position) => void; onSlett?: () => void; onVelg?: () => void }) {
  const kart = useKart();
  const el = useRef<HTMLDivElement>(document.createElement("div"));
  const markor = useRef<maplibre.Marker | null>(null);
  const cb = useRef({ onFlytt, onSlipp, onSlett, onVelg });
  cb.current = { onFlytt, onSlipp, onSlett, onVelg };

  useEffect(() => {
    if (!kart) return;
    const e = el.current;
    // Hjørnene ligger over midtpunktene, så det er hjørnet man får tak i når de står tett.
    e.style.zIndex = "2";
    const m = new maplibre.Marker({ element: e, draggable: true, anchor: "center" }).setLngLat([pos[0], pos[1]]).addTo(kart);
    m.on("dragstart", () => cb.current.onVelg?.());
    m.on("drag", () => {
      const p = m.getLngLat();
      cb.current.onFlytt([p.lng, p.lat]);
    });
    m.on("dragend", () => {
      const p = m.getLngLat();
      cb.current.onSlipp?.([p.lng, p.lat]);
    });
    const velg = (ev: Event) => {
      ev.stopPropagation();
      cb.current.onVelg?.();
    };
    const slett = (ev: Event) => {
      ev.stopPropagation();
      cb.current.onSlett?.();
    };
    e.addEventListener("click", velg);
    e.addEventListener("dblclick", slett);
    markor.current = m;
    return () => {
      e.removeEventListener("click", velg);
      e.removeEventListener("dblclick", slett);
      m.remove();
    };
    // Posisjonen oppdateres i effekten under.
  }, [kart]);

  useEffect(() => {
    const m = markor.current;
    const n = m?.getLngLat();
    if (m && (!n || n.lng !== pos[0] || n.lat !== pos[1])) m.setLngLat([pos[0], pos[1]]);
  }, [pos[0], pos[1]]);

  return createPortal(
    <span data-handtak className="grid size-12 cursor-grab place-items-center active:cursor-grabbing">
      <span className="size-5 rounded-full border-[3px] border-action bg-surface" />
    </span>,
    el.current,
  );
}

/** Lite punkt midt på en strekning. Trykk eller dra for å sette inn et nytt punkt der. */
function Midtpunkt({ pos, ...hendelser }: { pos: Position; onKlikk: () => void; onStart: () => void; onDra: (p: Position) => void; onSlutt: (p: Position) => void }) {
  const kart = useKart();
  const el = useRef<HTMLDivElement>(document.createElement("div"));
  const markor = useRef<maplibre.Marker | null>(null);
  const cb = useRef(hendelser);
  cb.current = hendelser;

  useEffect(() => {
    if (!kart) return;
    const e = el.current;
    e.style.zIndex = "1";
    const m = new maplibre.Marker({ element: e, draggable: true, anchor: "center" }).setLngLat([pos[0], pos[1]]).addTo(kart);
    m.on("dragstart", () => cb.current.onStart());
    m.on("drag", () => cb.current.onDra([m.getLngLat().lng, m.getLngLat().lat]));
    m.on("dragend", () => cb.current.onSlutt([m.getLngLat().lng, m.getLngLat().lat]));
    const klikk = (ev: Event) => {
      ev.stopPropagation();
      cb.current.onKlikk();
    };
    e.addEventListener("click", klikk);
    markor.current = m;
    return () => {
      e.removeEventListener("click", klikk);
      m.remove();
    };
  }, [kart]);

  useEffect(() => {
    markor.current?.setLngLat([pos[0], pos[1]]);
  }, [pos[0], pos[1]]);

  return createPortal(
    <span data-handtak title="Trykk eller dra for et nytt punkt" className="grid size-10 cursor-copy place-items-center">
      <span className="size-3 rounded-full border-2 border-action bg-surface opacity-80" />
    </span>,
    el.current,
  );
}

/** Så langt fra hverandre (piksler) må to hjørner ligge for at begge skal vises, og for at det er plass til et midtpunkt. */
const HJORNE_PX = 26;
const MIDT_PX = 90;
/** Så nær en kant fester et punkt seg når man slipper det. */
const FEST_PX = 9;
const FEST_MAKS_M = 2;

/** Zoomen når kartet har stoppet. Følges bare når den trengs. */
function useZoom(paa: boolean): number {
  const kart = useKart();
  const [zoom, setZoom] = useState(() => kart?.getZoom() ?? 0);
  useEffect(() => {
    if (!kart || !paa) return;
    const les = () => setZoom(kart.getZoom());
    les();
    kart.on("zoomend", les);
    return () => void kart.off("zoomend", les);
  }, [kart, paa]);
  return zoom;
}

function medPlass(ring: Position[], kart: maplibre.Map) {
  const px = ring.map((p) => kart.project([p[0], p[1]]));
  const hjorner = new Set<number>();
  px.forEach((p, i) => {
    if (![...hjorner].some((j) => p.dist(px[j]) < HJORNE_PX)) hjorner.add(i);
  });
  return { hjorner, midt: new Set(px.flatMap((p, i) => (p.dist(px[(i + 1) % px.length]) > MIDT_PX ? [i] : []))) };
}

/**
 * Håndtak for én eller flere ringer/linjer. `lukket` betyr at siste punkt henger sammen med første (område).
 * Ringene er åpne: uten gjentatt sluttpunkt.
 */
export function Punktredigering({
  ringer,
  lukket,
  glissent = false,
  fest,
  onEndre,
  onVelg,
}: {
  ringer: Position[][];
  lukket: boolean;
  /** Viser bare håndtakene det er plass til. Zoomer man inn, kommer resten. */
  glissent?: boolean;
  /** Finner kanten like ved når man slipper et punkt. `meter` er hvor langt unna den kan ligge. */
  fest?: (p: Position, meter: number) => Promise<Position>;
  onEndre: (ringer: Position[][]) => void;
  /** Kalles med ringen når et av hjørnene i den trykkes eller dras. */
  onVelg?: (ring: number) => void;
}) {
  const minst = lukket ? 3 : 2;
  // Mens man drar i et midtpunkt, står håndtakene slik de var da man begynte.
  const [grunnlag, setGrunnlag] = useState<Position[][] | null>(null);
  const zoom = useZoom(glissent);
  const kart = useKart();
  const vises = useMemo(() => (glissent && kart ? (grunnlag ?? ringer).map((r) => medPlass(r, kart)) : null), [glissent, kart, zoom, grunnlag ?? ringer]);
  const bytt = (ri: number, ny: Position[]) => onEndre(ringer.map((r, j) => (j === ri ? ny : r)));
  // Zoomer man inn, fester punktet seg bare til det som er helt inntil. Da kan man sette det akkurat der man vil.
  const na = useRef({ ringer, onEndre });
  na.current = { ringer, onEndre };
  const slipp = (ri: number, i: number, p: Position) => {
    if (!kart || !fest) return;
    const q = kart.project([p[0], p[1]]);
    const meter = kart.unproject(q).distanceTo(kart.unproject([q.x + FEST_PX, q.y]));
    void fest(p, Math.min(FEST_MAKS_M, meter)).then((k) => {
      const { ringer: r, onEndre: endre } = na.current;
      // Er noe annet endret i mellomtiden, lar vi det stå.
      const her = r[ri]?.[i];
      if (k === p || !her || her[0] !== p[0] || her[1] !== p[1]) return;
      endre(r.map((x, j) => (j === ri ? x.map((y, n) => (n === i ? k : y)) : x)));
    });
  };
  return (
    <>
      {(grunnlag ?? ringer).map((ring, ri) => {
        const antallStrekninger = lukket ? (ring.length >= 3 ? ring.length : 0) : ring.length - 1;
        return (
          <span key={ri}>
            {ring.map((p, i) => vises && !vises[ri].hjorner.has(i) ? null : (
              <Hjorne
                key={`h${ri}-${i}`}
                pos={p}
                onVelg={() => onVelg?.(ri)}
                onFlytt={(n) => bytt(ri, ring.map((x, j) => (j === i ? n : x)))}
                onSlipp={fest && ((n) => slipp(ri, i, n))}
                onSlett={ring.length > minst ? () => bytt(ri, ring.filter((_, j) => j !== i)) : undefined}
              />
            ))}
            {Array.from({ length: antallStrekninger }, (_, i) => {
              if (vises && !vises[ri].midt.has(i)) return null;
              const a = ring[i];
              const b = ring[(i + 1) % ring.length];
              return (
                <Midtpunkt
                  key={`m${ri}-${i}`}
                  pos={[(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]}
                  onKlikk={() => bytt(ri, [...ring.slice(0, i + 1), [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], ...ring.slice(i + 1)])}
                  onStart={() => {
                    onVelg?.(ri);
                    setGrunnlag(ringer);
                  }}
                  onDra={(n) => bytt(ri, [...ring.slice(0, i + 1), n, ...ring.slice(i + 1)])}
                  onSlutt={(n) => {
                    setGrunnlag(null);
                    if (fest) slipp(ri, i + 1, n);
                  }}
                />
              );
            })}
          </span>
        );
      })}
    </>
  );
}
