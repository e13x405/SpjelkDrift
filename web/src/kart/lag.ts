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
