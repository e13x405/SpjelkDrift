// Lagstiler for kartene. Fargene kommer fra designtokenene.
import type { LayerSpecification } from "maplibre-gl";
import { kartfarger } from "./farger";

/** Et lag uten kilde. Kilden settes av GeoJsonLag. */
export type Lag = LayerSpecification extends infer L ? (L extends unknown ? Omit<L, "source"> : never) : never;

/** Steder: vei som strek, område som flate, punkt som sirkel. `valgt` = true utheves. */
export function stedLag(prefix: string): Lag[] {
  const f = kartfarger();
  const farge = ["case", ["boolean", ["get", "valgt"], false], f.link, f.text] as unknown as string;
  return [
    {
      id: `${prefix}-flate`,
      type: "fill",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": f.action, "fill-opacity": 0.18 },
    },
    {
      id: `${prefix}-kant`,
      type: "line",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "line-color": farge, "line-width": 2 },
    },
    {
      id: `${prefix}-vei-under`,
      type: "line",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": f.onAction, "line-width": 8 },
    },
    {
      id: `${prefix}-vei`,
      type: "line",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": f.action, "line-width": 5 },
    },
    {
      id: `${prefix}-punkt`,
      type: "circle",
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": 7,
        "circle-color": f.action,
        "circle-stroke-color": f.onAction,
        "circle-stroke-width": 2.5,
      },
    },
  ];
}

/** Stedene i Live: grønt er kjørt, hvitt gjenstår, gult er hoppet over, blått er der bilen er. Resten er dempet. */
export function liveStedLag(prefix: string): Lag[] {
  const f = kartfarger();
  const velg = (ferdig: unknown, her: unknown, hoppet: unknown, venter: unknown, utenfor: unknown) =>
    ["match", ["get", "tilstand"], "ferdig", ferdig, "her", her, "hoppet_over", hoppet, "venter", venter, utenfor] as unknown as string;
  const tall = velg as unknown as (...v: number[]) => number;
  const strek = velg(f.ok, f.action, f.warn, f.text, f.muted);
  return [
    {
      id: `${prefix}-flate`,
      type: "fill",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": velg(f.ok, f.action, f.warn, f.bg, f.muted), "fill-opacity": tall(0.3, 0.3, 0.2, 0.6, 0.08) },
    },
    {
      id: `${prefix}-kant`,
      type: "line",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "line-color": strek, "line-width": 2, "line-opacity": tall(1, 1, 1, 1, 0.4) },
    },
    {
      id: `${prefix}-vei`,
      type: "line",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": strek, "line-width": 5, "line-opacity": tall(1, 1, 1, 0.8, 0.3) },
    },
    {
      id: `${prefix}-punkt`,
      type: "circle",
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": tall(7, 8, 7, 7, 4),
        "circle-color": velg(f.ok, f.action, f.warn, f.bg, f.muted),
        "circle-opacity": tall(1, 1, 1, 1, 0.4),
        "circle-stroke-color": velg(f.bg, f.bg, f.bg, f.text, f.bg),
        "circle-stroke-width": tall(2, 2, 2, 2.5, 0),
      },
    },
  ];
}

/**
 * Steder og streker på rutesidene. `tilstand`: «med» er på ruta man ser på, «ferdig» er alt kjørt på turen som pågår,
 * «oversikt» når ingen rute er valgt, «uten» står ikke på noen rute, og «andre» er dempet.
 */
export function ruteStedLag(prefix: string): Lag[] {
  const f = kartfarger();
  const velg = (med: unknown, ferdig: unknown, oversikt: unknown, uten: unknown, andre: unknown) =>
    ["match", ["get", "tilstand"], "med", med, "ferdig", ferdig, "oversikt", oversikt, "uten", uten, andre] as unknown as string;
  const tall = velg as unknown as (...v: number[]) => number;
  const strek = velg(f.action, f.ok, f.text, f.warn, f.muted);
  return [
    {
      id: `${prefix}-flate`,
      type: "fill",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "fill-color": strek, "fill-opacity": tall(0.25, 0.25, 0.12, 0.2, 0.08) },
    },
    {
      id: `${prefix}-kant`,
      type: "line",
      filter: ["==", ["geometry-type"], "Polygon"],
      paint: { "line-color": strek, "line-width": tall(3, 3, 2, 3, 1.5), "line-opacity": tall(1, 1, 0.7, 1, 0.6) },
    },
    {
      id: `${prefix}-vei`,
      type: "line",
      filter: ["==", ["geometry-type"], "LineString"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": strek, "line-width": tall(6, 6, 4, 6, 4), "line-opacity": tall(1, 1, 0.7, 1, 0.45) },
    },
    {
      id: `${prefix}-punkt`,
      type: "circle",
      filter: ["==", ["geometry-type"], "Point"],
      paint: {
        "circle-radius": tall(7, 7, 4.5, 7, 5),
        "circle-color": velg(f.action, f.ok, f.text, f.bg, f.bg),
        "circle-stroke-color": velg(f.onAction, f.bg, f.bg, f.warn, f.muted),
        "circle-stroke-width": tall(2.5, 2, 1.5, 3.5, 2),
      },
    },
  ];
}

/** Streken gjennom stedene på hver rute. Den valgte er blå, og en bred usynlig strek gjør dem lette å treffe. */
export function ruteStrekLag(prefix: string): Lag[] {
  const f = kartfarger();
  const med = ["==", ["get", "tilstand"], "med"] as unknown as string;
  const hvis = (ja: unknown, nei: unknown) => ["case", med, ja, nei];
  const rund = { "line-cap": "round", "line-join": "round" } as const;
  return [
    { id: `${prefix}-treff`, type: "line", layout: rund, paint: { "line-color": f.text, "line-width": 18, "line-opacity": 0 } },
    { id: `${prefix}-under`, type: "line", filter: med as never, layout: rund, paint: { "line-color": f.bg, "line-width": 8 } },
    {
      id: `${prefix}-strek`,
      type: "line",
      layout: rund,
      paint: {
        "line-color": hvis(f.action, f.text) as unknown as string,
        "line-width": hvis(4.5, 2) as unknown as number,
        "line-opacity": ["match", ["get", "tilstand"], "med", 1, "oversikt", 0.45, 0.12] as unknown as number,
      },
    },
  ];
}

/** Lagene som er klikkbare i stedLag og ruteStedLag. */
export const klikkbareStedLag = (prefix: string) => [`${prefix}-flate`, `${prefix}-vei`, `${prefix}-punkt`];

/** Det som tegnes nå: tykk Miami-blå strek og knekkpunkter som kan sees på alle grunnkart. */
export function tegneLag(): Lag[] {
  const f = kartfarger();
  return [
    {
      id: "tegn-flate",
      type: "fill",
      filter: ["all", ["==", ["get", "del"], "form"], ["==", ["geometry-type"], "Polygon"]],
      paint: { "fill-color": f.action, "fill-opacity": 0.2 },
    },
    {
      id: "tegn-under",
      type: "line",
      filter: ["all", ["==", ["get", "del"], "form"], ["!=", ["geometry-type"], "Point"]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": f.onAction, "line-width": 10 },
    },
    {
      id: "tegn-strek",
      type: "line",
      filter: ["all", ["==", ["get", "del"], "form"], ["!=", ["geometry-type"], "Point"]],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": f.action, "line-width": 6 },
    },
    {
      id: "tegn-punkt",
      type: "circle",
      filter: ["all", ["==", ["get", "del"], "form"], ["==", ["geometry-type"], "Point"]],
      paint: { "circle-radius": 9, "circle-color": f.action, "circle-stroke-color": f.onAction, "circle-stroke-width": 3 },
    },
    {
      id: "tegn-knekk",
      type: "circle",
      filter: ["==", ["get", "del"], "knekk"],
      paint: {
        "circle-radius": 6,
        "circle-color": ["case", ["boolean", ["get", "siste"], false], f.surface, f.action] as unknown as string,
        "circle-stroke-color": f.onAction,
        "circle-stroke-width": 2.5,
      },
    },
  ];
}

/** Sporet etter en pågående tur. */
export function sporLag(id: string): Lag[] {
  const f = kartfarger();
  return [
    {
      id: `${id}-linje`,
      type: "line",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": f.ok, "line-width": 5, "line-opacity": 0.85 },
    },
  ];
}

/** Avspilling av en brøyting: en hvit, ryddet stripe med blå kjerne. */
export function avspillingLag(id: string): Lag[] {
  const f = kartfarger();
  const rund = { "line-cap": "round", "line-join": "round" } as const;
  return [
    { id: `${id}-ryddet`, type: "line", layout: rund, paint: { "line-color": f.bg, "line-width": 11 } },
    { id: `${id}-spor`, type: "line", layout: rund, paint: { "line-color": f.action, "line-width": 4.5 } },
  ];
}

/** Veiroder i en rute: jobb er hel linje i grønt, transport er stiplet og dempet. */
export function veirodeLag(prefix: string): Lag[] {
  const f = kartfarger();
  return [
    {
      id: `${prefix}-jobb-under`,
      type: "line",
      filter: ["==", ["get", "kind"], "jobb"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": f.bg, "line-width": 9 },
    },
    {
      id: `${prefix}-jobb`,
      type: "line",
      filter: ["==", ["get", "kind"], "jobb"],
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": f.ok, "line-width": 5 },
    },
    {
      id: `${prefix}-transport`,
      type: "line",
      filter: ["==", ["get", "kind"], "transport"],
      layout: { "line-join": "round" },
      paint: { "line-color": f.muted, "line-width": 3, "line-dasharray": [2, 2] },
    },
  ];
}

/** Raskeste kjørevei mellom stedene, beregnet automatisk: stiplet blå strek under veiene i ruta. */
export function autoTransportLag(prefix: string): Lag[] {
  const f = kartfarger();
  return [
    {
      id: `${prefix}-linje`,
      type: "line",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": f.link, "line-width": 3, "line-dasharray": [1.5, 2] },
    },
  ];
}

/**
 * Rutetegneren. `del`: «strek» og «flate» er det som tegnes, «neste» er forslaget fram til pekeren, «punkt» er trykkene
 * og «forste» er hjørnet man lukker på. Hvit kant gjør at det synes på alle kartene.
 */
export function rutetegnerLag(): Lag[] {
  const f = kartfarger();
  const er = (...del: string[]) => ["in", ["get", "del"], ["literal", del]] as never;
  const rund = { "line-cap": "round", "line-join": "round" } as const;
  return [
    { id: "rt-flate", type: "fill", filter: er("flate"), paint: { "fill-color": f.action, "fill-opacity": 0.25 } },
    { id: "rt-under", type: "line", filter: er("strek", "neste"), layout: rund, paint: { "line-color": f.bg, "line-width": 9 } },
    { id: "rt-strek", type: "line", filter: er("strek"), layout: rund, paint: { "line-color": f.action, "line-width": 5.5 } },
    { id: "rt-neste", type: "line", filter: er("neste"), layout: rund, paint: { "line-color": f.action, "line-width": 5.5, "line-opacity": 0.5 } },
    {
      id: "rt-punkt",
      type: "circle",
      filter: er("punkt", "forste"),
      paint: {
        "circle-radius": ["match", ["get", "del"], "forste", 9, 5.5] as unknown as number,
        "circle-color": f.bg,
        "circle-stroke-color": f.action,
        "circle-stroke-width": 3,
      },
    },
  ];
}

/** Kjøreveien mellom stegene i rutetegneren. Stiplet der vi bare vet luftlinjen. */
export function kjorestrekLag(prefix: string): Lag[] {
  const f = kartfarger();
  const rund = { "line-cap": "round", "line-join": "round" } as const;
  return [
    { id: `${prefix}-under`, type: "line", layout: rund, paint: { "line-color": f.bg, "line-width": 6, "line-opacity": 0.9 } },
    { id: `${prefix}-vei`, type: "line", filter: ["==", ["get", "luft"], false], layout: rund, paint: { "line-color": f.link, "line-width": 3 } },
    { id: `${prefix}-luft`, type: "line", filter: ["==", ["get", "luft"], true], layout: rund, paint: { "line-color": f.link, "line-width": 2.5, "line-dasharray": [0.5, 2.2] } },
  ];
}
