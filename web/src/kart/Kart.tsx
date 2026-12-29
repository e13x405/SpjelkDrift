// Kartflate med lagvelger (Kart / Gråtone / Flyfoto). Barn legger til egne lag via KartContext.
import "maplibre-gl/dist/maplibre-gl.css";
import * as maplibregl from "maplibre-gl";
// Vite bunter arbeidstråden til MapLibre som én fil, både i utvikling og i bygget app.
import arbeidstrad from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import {
  type GeoJSONSourceSpecification,
  type LayerSpecification,
  type LngLatBoundsLike,
  type Map as MlMap,
  type MapMouseEvent,
} from "maplibre-gl";
import type { Feature, FeatureCollection, Geometry, Position } from "geojson";
import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { Kartsok } from "./Kartsok";
import type { Lag } from "./lag";
import { grunnstil, kartkilder, lagreGrunnkart, lagretGrunnkart, lagreUtsnitt, NORGE, roligStil, sistUtsnitt, type Grunnkart } from "./grunnkart";
import { tegnbar } from "./ryddFlate";

maplibregl.setWorkerUrl(arbeidstrad);

const KartContext = createContext<MlMap | null>(null);

export function useKart() {
  return useContext(KartContext);
}

export function Kart({
  children,
  className,
  avgrens,
  zoomTil,
  markor,
  rolig = false,
  sok = !rolig,
  dekket,
  kartvalg = "bottom-3 left-3",
}: {
  children?: ReactNode;
  className?: string;
  /** Zoom til dette området første gang det er kjent. */
  avgrens?: LngLatBoundsLike | null;
  /** Zoom (med animasjon) hver gang nøkkelen endres, f.eks. når en sjåfør velges. */
  zoomTil?: { nokkel: string; avgrens: LngLatBoundsLike; maksZoom?: number } | null;
  /** CSS-markør på kartet, f.eks. «crosshair» mens man tegner. */
  markor?: string;
  /** Søkefelt for stedsnavn og adresser oppe til venstre. */
  sok?: boolean;
  /** Dempet bakgrunn uten søk og kartvalg, der kartet er en del av siden og ikke et verktøy. */
  rolig?: boolean;
  /** Hvor mange piksler som er dekket av noe annet. Innholdet plasseres i det som er igjen. */
  dekket?: () => { venstre: number; bunn: number };
  /** Hvor kartvalget står, når noe annet ligger nederst i kartet. */
  kartvalg?: string;
}) {
  const boks = useRef<HTMLDivElement>(null);
  const [kart, setKart] = useState<MlMap | null>(null);
  const [grunnkart, setGrunnkart] = useState<Grunnkart>(lagretGrunnkart);
  const zoomet = useRef(false);
  // Søkefeltet dekker toppen av kartet og kartvalget bunnen, så innholdet må mellom dem.
  const marg = (onsket: number) => {
    // På et lavt kart (telefon) ville full marg presset innholdet sammen til en liten klump.
    const m = Math.min(onsket, (boks.current?.clientHeight ?? Infinity) * 0.15);
    const { venstre, bunn } = dekket?.() ?? { venstre: 0, bunn: 0 };
    return { top: sok ? Math.max(m, 100) : m, right: m, bottom: Math.max(m, 64) + bunn, left: m + venstre };
  };

  useEffect(() => {
    const m = new maplibregl.Map({
      container: boks.current!,
      style: rolig ? roligStil() : grunnstil(grunnkart),
      ...(sistUtsnitt() ?? NORGE),
      attributionControl: { compact: false },
      doubleClickZoom: false,
      dragRotate: false,
      pitchWithRotate: false,
      // To fingre rett opp eller ned flytter kartet. Ellers ville de vippet det.
      touchPitch: false,
    });
    m.touchZoomRotate.disableRotation();
    // Det rolige kartet er lite på telefon, og der zoomer man med fingrene.
    if (!rolig || window.matchMedia("(min-width: 1024px)").matches) m.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right");
    // Ikke «load»: den venter på kartflisene, så steder og biler kom først når hele bakgrunnen var hentet.
    m.once("style.load", () => setKart(m));
    m.on("moveend", () => lagreUtsnitt(m.getCenter().toArray(), m.getZoom()));
    return () => {
      setKart(null);
      m.remove();
    };
    // Grunnkartet byttes under uten å lage kartet på nytt.
  }, []);

  useEffect(() => {
    if (!kart || rolig) return;
    const stil = grunnstil(grunnkart);
    const forste = kart.getStyle().layers.find((l) => l.id !== "grunnkart")?.id;
    if (kart.getLayer("grunnkart")) kart.removeLayer("grunnkart");
    if (kart.getSource("grunnkart")) kart.removeSource("grunnkart");
    kart.addSource("grunnkart", stil.sources.grunnkart);
    kart.addLayer(stil.layers[0], forste);
    lagreGrunnkart(grunnkart);
  }, [kart, grunnkart]);

  useEffect(() => {
    if (!kart || !avgrens || zoomet.current) return;
    zoomet.current = true;
    kart.fitBounds(avgrens, { padding: marg(60), maxZoom: 17, duration: 0 });
  }, [kart, avgrens]);

  const sistZoomNokkel = useRef<string | null>(null);
  useEffect(() => {
    if (!kart || !zoomTil || sistZoomNokkel.current === zoomTil.nokkel) return;
    sistZoomNokkel.current = zoomTil.nokkel;
    kart.fitBounds(zoomTil.avgrens, { padding: marg(80), maxZoom: zoomTil.maksZoom ?? 16, duration: 600 });
  }, [kart, zoomTil]);

  useEffect(() => {
    if (kart) kart.getCanvas().style.cursor = markor ?? "";
  }, [kart, markor]);

  return (
    <div className={"relative overflow-hidden " + (rolig ? "" : "rounded-card ") + (className ?? "")}>
      {/* Inline stil fordi MapLibre setter position: relative på kartboksen. */}
      <div ref={boks} style={{ position: "absolute", inset: 0 }} />
      {!rolig && kartkilder.length > 1 && (
        <div
          role="radiogroup"
          aria-label="Kartlag"
          className={"absolute z-10 flex gap-0.5 rounded-control border border-line bg-bg p-1 " + kartvalg}
        >
          {kartkilder.map((k) => (
            <button
              key={k.id}
              type="button"
              role="radio"
              aria-checked={grunnkart === k.id}
              onClick={() => setGrunnkart(k.id)}
              className={
                "h-12 rounded-control px-3.5 text-sm " +
                (grunnkart === k.id ? "bg-raised font-semibold text-text" : "font-medium text-text hover:bg-raised")
              }
            >
              {k.navn}
            </button>
          ))}
        </div>
      )}
      {kart && (
        <KartContext.Provider value={kart}>
          {sok && <Kartsok />}
          {children}
        </KartContext.Provider>
      )}
    </div>
  );
}

/** Et GeoJSON-lag. Data byttes uten å lage laget på nytt. */
export function GeoJsonLag({
  id,
  data,
  lag,
}: {
  id: string;
  data: FeatureCollection | Feature;
  lag: Lag[];
}) {
  const kart = useKart();

  useEffect(() => {
    if (!kart) return;
    const kilde: GeoJSONSourceSpecification = { type: "geojson", data: tegnbar(data) };
    kart.addSource(id, kilde);
    for (const l of lag) kart.addLayer({ ...l, source: id } as LayerSpecification);
    return () => {
      // Kartet kan være fjernet allerede når siden lukkes.
      if (!kart.style) return;
      for (const l of lag) if (kart.getLayer(l.id)) kart.removeLayer(l.id);
      if (kart.getSource(id)) kart.removeSource(id);
    };
    // Lagene settes én gang; data oppdateres i neste effekt.
  }, [kart, id]);

  useEffect(() => {
    if (!kart) return;
    const kilde = kart.getSource(id) as maplibregl.GeoJSONSource | undefined;
    kilde?.setData(tegnbar(data));
  }, [kart, id, data]);

  return null;
}

/** Lytter på klikk i kartet (eller på et bestemt lag). */
export function useKartKlikk(
  handler: ((e: MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }) => void) | null,
  lag?: string[],
) {
  const kart = useKart();
  const ref = useRef(handler);
  ref.current = handler;
  const lagNokkel = lag?.join("|");
  useEffect(() => {
    if (!kart) return;
    const fn = (e: MapMouseEvent & { features?: maplibregl.MapGeoJSONFeature[] }) => ref.current?.(e);
    const lagId = lagNokkel?.split("|");
    if (lagId) {
      kart.on("click", lagId, fn);
      const inn = () => (kart.getCanvas().style.cursor = "pointer");
      const ut = () => (kart.getCanvas().style.cursor = "");
      kart.on("mouseenter", lagId, inn);
      kart.on("mouseleave", lagId, ut);
      return () => {
        kart.off("click", lagId, fn);
        kart.off("mouseenter", lagId, inn);
        kart.off("mouseleave", lagId, ut);
      };
    }
    kart.on("click", fn);
    return () => {
      kart.off("click", fn);
    };
  }, [kart, lagNokkel]);
}

/** Avgrensning rundt en samling geometrier, eller null hvis den er tom. */
export function avgrensning(geometrier: (Geometry | null | undefined)[]): LngLatBoundsLike | null {
  const b = new maplibregl.LngLatBounds();
  let noe = false;
  const ta = (c: Position) => {
    b.extend([c[0], c[1]]);
    noe = true;
  };
  const gå = (g: Geometry) => {
    switch (g.type) {
      case "Point":
        return ta(g.coordinates);
      case "LineString":
      case "MultiPoint":
        return g.coordinates.forEach(ta);
      case "Polygon":
      case "MultiLineString":
        return g.coordinates.forEach((r) => r.forEach(ta));
      case "MultiPolygon":
        return g.coordinates.forEach((p) => p.forEach((r) => r.forEach(ta)));
      case "GeometryCollection":
        return g.geometries.forEach(gå);
    }
  };
  geometrier.forEach((g) => g && gå(g));
  return noe ? b : null;
}
