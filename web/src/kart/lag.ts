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

/** Lagene som er klikkbare i stedLag. */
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

/** Veiroder i en rute: jobb er hel linje i grønt, transport er stiplet og dempet, område er en grønn flate. */
export function veirodeLag(prefix: string): Lag[] {
  const f = kartfarger();
  return [
    {
      id: `${prefix}-omrade-flate`,
      type: "fill",
      filter: ["==", ["get", "kind"], "omrade"],
      paint: { "fill-color": f.ok, "fill-opacity": 0.22 },
    },
    {
      id: `${prefix}-omrade-kant`,
      type: "line",
      filter: ["==", ["get", "kind"], "omrade"],
      layout: { "line-join": "round" },
      paint: { "line-color": f.ok, "line-width": 3 },
    },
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
