// Hjelp til rette hjørner når man tegner en plass: siden retter seg inn mot 90°, og mot hjørnet man startet i.
import type { Position } from "geojson";

const GRADER = 7;

/** Retter pekeren inn når siden er nær en rett vinkel. `naer` er hvor mange meter unna den slipper. */
export function rettHjorne(hjorner: Position[], p: Position, naer: number): { p: Position; rett: boolean } {
  if (hjorner.length < 2) return { p, rett: false };
  const b = hjorner[hjorner.length - 1];
  const kLon = 111_320 * Math.cos((b[1] * Math.PI) / 180);
  const kLat = 110_574;
  const xy = (q: Position) => [(q[0] - b[0]) * kLon, (q[1] - b[1]) * kLat];
  const [ax, ay] = xy(hjorner[hjorner.length - 2]);
  const [px, py] = xy(p);
  const lengde = Math.hypot(px, py);
  const la = Math.hypot(ax, ay);
  if (!lengde || !la) return { p, rett: false };
  // Retningen vinkelrett på forrige side.
  let [nx, ny] = [-ay / la, ax / la];
  if (px * nx + py * ny < 0) [nx, ny] = [-nx, -ny];
  let langs = px * nx + py * ny;
  const ut = Math.abs(px * -ny + py * nx);
  if (ut > naer || Math.atan2(ut, langs) > (GRADER * Math.PI) / 180) return { p, rett: false };
  // Det siste hjørnet i en firkant: stopp rett overfor det første.
  if (hjorner.length >= 3) {
    const [fx, fy] = xy(hjorner[0]);
    const mal = fx * nx + fy * ny;
    if (mal > 0 && Math.abs(mal - langs) < naer) langs = mal;
  }
  return { p: [b[0] + (langs * nx) / kLon, b[1] + (langs * ny) / kLat], rett: true };
}
