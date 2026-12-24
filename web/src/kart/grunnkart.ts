// Grunnkart for alle kartene i web-appen.
// Kartverket topo og gråtone er gratis med kreditering (©Kartverket).
// Flyfoto er en byttbar kilde: Norge i bilder er lisensiert, så adressen settes i miljøet
// (VITE_FLYFOTO_URL og VITE_FLYFOTO_KREDITT). Uten den vises ikke flyfoto-valget.
import type { StyleSpecification } from "maplibre-gl";
import { erMork, kartfarger } from "./farger";

export type Grunnkart = "topo" | "graatone" | "flyfoto";

export interface Kartkilde {
  id: Grunnkart;
  navn: string;
  tiles: string[];
  kreditt: string;
  maksZoom: number;
}

const kartverket = (lag: string) =>
  `https://cache.kartverket.no/v1/wmts/1.0.0/${lag}/default/webmercator/{z}/{y}/{x}.png`;

export const kartkilder: Kartkilde[] = [
  { id: "topo", navn: "Kart", tiles: [kartverket("topo")], kreditt: "©Kartverket", maksZoom: 18 },
  { id: "graatone", navn: "Gråtone", tiles: [kartverket("topograatone")], kreditt: "©Kartverket", maksZoom: 18 },
];

const flyfotoUrl = import.meta.env.VITE_FLYFOTO_URL as string | undefined;
if (flyfotoUrl) {
  kartkilder.push({
    id: "flyfoto",
    navn: "Flyfoto",
    tiles: [flyfotoUrl],
    kreditt: (import.meta.env.VITE_FLYFOTO_KREDITT as string | undefined) ?? "",
    maksZoom: Number(import.meta.env.VITE_FLYFOTO_MAKS_ZOOM ?? 19),
  });
}

const LAGRET = "sd.grunnkart";

export function lagretGrunnkart(): Grunnkart {
  const v = localStorage.getItem(LAGRET);
  return kartkilder.some((k) => k.id === v) ? (v as Grunnkart) : "graatone";
}

export function lagreGrunnkart(id: Grunnkart) {
  localStorage.setItem(LAGRET, id);
}

const UTSNITT = "sd.kartutsnitt";

/** Der kartet sist sto. Da åpner neste kart i nærheten av arbeidet, ikke med hele landet. */
export function sistUtsnitt(): { center: [number, number]; zoom: number } | null {
  try {
    const { center, zoom } = JSON.parse(localStorage.getItem(UTSNITT) ?? "null");
    return [center[0], center[1], zoom].every(Number.isFinite) ? { center, zoom } : null;
  } catch {
    return null;
  }
}

export function lagreUtsnitt(center: [number, number], zoom: number) {
  try {
    localStorage.setItem(UTSNITT, JSON.stringify({ center, zoom }));
  } catch {
    // Uten lagring åpner kartet på Midt-Norge.
  }
}

/** Midt-Norge som start når vi ikke har noe annet å vise. */
export const NORGE = { center: [10.4, 63.4] as [number, number], zoom: 4.5 };

export function grunnstil(id: Grunnkart): StyleSpecification {
  const kilde = kartkilder.find((k) => k.id === id) ?? kartkilder[0];
  return {
    version: 8,
    sources: {
      grunnkart: {
        type: "raster",
        tiles: kilde.tiles,
        tileSize: 256,
        maxzoom: kilde.maksZoom,
        attribution: kilde.kreditt,
      },
    },
    layers: [{ id: "grunnkart", type: "raster", source: "grunnkart" }],
  };
}

/** Gråtonekartet dempet mot en flate i vår egen farge: som nysnø om dagen, og mørkt når skjermen er mørk. */
export function roligStil(): StyleSpecification {
  const stil = grunnstil("graatone");
  const f = kartfarger();
  const mork = erMork();
  return {
    ...stil,
    layers: [
      { id: "bunn", type: "background", paint: { "background-color": mork ? f.bg : f.accentBg } },
      {
        id: "grunnkart",
        type: "raster",
        source: "grunnkart",
        // Laveste lysstyrke over høyeste snur lyst og mørkt, så samme kart brukes i mørk modus.
        paint: mork
          ? { "raster-opacity": 0.45, "raster-brightness-min": 1, "raster-brightness-max": 0, "raster-contrast": 0.1 }
          : { "raster-opacity": 0.36, "raster-brightness-min": 0.1 },
      },
    ],
  };
}
