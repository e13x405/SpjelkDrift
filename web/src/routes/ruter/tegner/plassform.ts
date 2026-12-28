// Legger til og tar bort på en plass. Alt annet ved formen står som det var, også punkter man har satt for hånd.
import type { Geometry, Position } from "geojson";
import polygonClipping, { type MultiPolygon } from "polygon-clipping";
import { formerAv, geometriAvFormer, type Form } from "../../../kart/former";
import { arealM2 } from "../../../lib/geo";

/** Biter og hull mindre enn dette er rusk etter regningen. */
const RUSK_M2 = 6;

const tilPoly = (g: Geometry) => (g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []) as MultiPolygon;

const rydd = (m: MultiPolygon): Geometry | null => {
  const former = formerAv({ type: "MultiPolygon", coordinates: m as Position[][][] })
    .map(([ytre, ...oyer]): Form => [ytre, ...oyer.filter((o) => arealM2(o) >= RUSK_M2)])
    .filter(([ytre]) => arealM2(ytre) >= RUSK_M2);
  return former.length ? geometriAvFormer(former) : null;
};

export const medFormer = (g: Geometry, nye: Form[]): Geometry => rydd(polygonClipping.union(tilPoly(g), tilPoly(geometriAvFormer(nye)))) ?? g;

/** Plassen uten det som er tegnet, eller null når det ikke blir noe igjen. */
export const utenFormer = (g: Geometry, bort: Form[]): Geometry | null => rydd(polygonClipping.difference(tilPoly(g), tilPoly(geometriAvFormer(bort))));
