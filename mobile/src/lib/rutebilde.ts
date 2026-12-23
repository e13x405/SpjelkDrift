// Regner ut hvilke kartfliser og hvilken strek som viser en rute i et lite bilde. Rene funksjoner uten native moduler.
import type { P } from "./vei";

/** Verden i web-mercator, 256 enheter bred, med y nedover. Samme inndeling som kartflisene. */
const tilX = (lon: number) => ((lon + 180) / 360) * 256;
const tilY = (lat: number) => (0.5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI)) * 256;
/** Så mange punkter per enhet er omtrent én meter per punkt i Norge. Nærmere blir det ingen gater å se. */
const MAKS = 156_543 / 2;

export const tilVerden = (p: P) => ({ x: tilX(p.lon), y: tilY(p.lat) });
/** Hvor mange punkter på skjermen en enhet er, når kartet viser så mange meter per punkt. */
export const punkterPerEnhet = (lat: number, mPerPunkt: number) => (156_543 * Math.cos((lat * Math.PI) / 180)) / mPerPunkt;

/** Midten av bildet og hvor mange punkter en enhet er. */
export type Utsnitt = { x: number; y: number; skala: number };

export function utsnitt(punkter: P[], bredde: number, hoyde: number, luft: number): Utsnitt {
  const x = punkter.map((p) => tilX(p.lon));
  const y = punkter.map((p) => tilY(p.lat));
  const [v, h, o, n] = [Math.min(...x), Math.max(...x), Math.min(...y), Math.max(...y)];
  const skala = Math.min((bredde - luft * 2) / Math.max(h - v, 1e-9), (hoyde - luft * 2) / Math.max(n - o, 1e-9), MAKS);
  return { x: (v + h) / 2, y: (o + n) / 2, skala };
}

/** Punktet i bildet, regnet fra midten. */
export const iBildet = (u: Utsnitt, p: P): [number, number] => [(tilX(p.lon) - u.x) * u.skala, (tilY(p.lat) - u.y) * u.skala];

export type Flis = { z: number; x: number; y: number; venstre: number; topp: number; str: number };

/** Flisene som dekker en flate rundt midten: så langt til hver side som `dekk` sier. */
export function fliser(u: Utsnitt, dekk: { venstre: number; hoyre: number; opp: number; ned: number }): Flis[] {
  const z = Math.min(Math.max(Math.ceil(Math.log2(u.skala)), 0), 18);
  const n = 2 ** z;
  const str = (256 * u.skala) / n;
  const nr = (verdi: number) => Math.floor((verdi / 256) * n);
  const ut: Flis[] = [];
  for (let y = nr(u.y - dekk.opp / u.skala); y <= nr(u.y + dekk.ned / u.skala); y++)
    for (let x = nr(u.x - dekk.venstre / u.skala); x <= nr(u.x + dekk.hoyre / u.skala); x++)
      if (x >= 0 && y >= 0 && x < n && y < n) ut.push({ z, x, y, venstre: x * str - u.x * u.skala, topp: y * str - u.y * u.skala, str });
  return ut;
}
