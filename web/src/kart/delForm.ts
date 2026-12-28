// Deler et område i to langs en strek. Halvdelene ligger kant i kant, uten glipe og uten overlapp.
import type { Geometry, Position } from "geojson";
import polygonClipping, { type MultiPolygon } from "polygon-clipping";
import { arealAv, formerAv, geometriAvFormer, type Form } from "./former";
import { arealM2 } from "../lib/geo";

/** Så langt streken forlenges forbi endene, så den alltid går helt over plassen. */
const FORLENG_M = 2000;
/** Biter og hull mindre enn dette er rusk etter regningen. */
const RUSK_M2 = 6;

function rydd(m: MultiPolygon): Geometry | null {
  const former = formerAv({ type: "MultiPolygon", coordinates: m as Position[][][] })
    .map(([ytre, ...oyer]): Form => [ytre, ...oyer.filter((o) => arealM2(o) >= RUSK_M2)])
    .filter(([ytre]) => arealM2(ytre) >= RUSK_M2);
  return former.length ? geometriAvFormer(former) : null;
}

/**
 * De to delene av `g` på hver side av streken, den største først. Null når streken ikke deler området.
 * To punkter inne på plassen er nok: streken forlenges ut til kanten av seg selv.
 */
export function delLangs(g: Geometry, strek: Position[]): [Geometry, Geometry] | null {
  if (strek.length < 2 || (g.type !== "Polygon" && g.type !== "MultiPolygon")) return null;
  // Regnes i meter rundt det første punktet.
  const [lon0, lat0] = strek[0];
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110_540;
  const tilM = ([lon, lat]: Position): [number, number] => [(lon - lon0) * kx, (lat - lat0) * ky];
  const tilGrader = ([x, y]: [number, number]): [number, number] => [lon0 + x / kx, lat0 + y / ky];
  // To klikk på samme sted gir ingen retning.
  const p = strek.map(tilM).filter((q, i, alle) => i === 0 || Math.hypot(q[0] - alle[i - 1][0], q[1] - alle[i - 1][1]) > 0.5);
  if (p.length < 2) return null;
  const forleng = (fra: [number, number], til: [number, number]): [number, number] => {
    const l = Math.hypot(til[0] - fra[0], til[1] - fra[1]);
    return [til[0] + ((til[0] - fra[0]) / l) * FORLENG_M, til[1] + ((til[1] - fra[1]) / l) * FORLENG_M];
  };
  const start = forleng(p[1], p[0]);
  const slutt = forleng(p[p.length - 2], p[p.length - 1]);
  const [dx, dy] = [slutt[0] - start[0], slutt[1] - start[1]];
  const lengde = Math.hypot(dx, dy);
  if (lengde < 1) return null;
  const [nx, ny] = [(-dy / lengde) * FORLENG_M * 3, (dx / lengde) * FORLENG_M * 3];
  // Alt på den ene siden av streken.
  const side = [start, ...p.slice(1, -1), slutt, [slutt[0] + nx, slutt[1] + ny], [start[0] + nx, start[1] + ny], start] as [number, number][];
  const flate = (g.type === "Polygon" ? [g.coordinates] : g.coordinates) as MultiPolygon;
  try {
    const kniv: MultiPolygon = [[side.map(tilGrader)]];
    const en = rydd(polygonClipping.intersection(flate, kniv));
    const to = rydd(polygonClipping.difference(flate, kniv));
    if (!en || !to) return null;
    return arealAv(en) >= arealAv(to) ? [en, to] : [to, en];
  } catch {
    return null;
  }
}
