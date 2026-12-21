// Forslag til kjørerekkefølge og små hjelpere for å ordne en liste. Ren funksjon uten nettverk,
// så den virker også uten dekning og koster ingenting i drift.
import type { Position } from "geojson";
import { avstandM } from "./geo";

/** Flytter elementet på plass `fra` til plass `til`. */
export function flyttElement<T>(liste: readonly T[], fra: number, til: number): T[] {
  if (fra === til || fra < 0 || til < 0 || fra >= liste.length || til >= liste.length) return liste.slice();
  const n = liste.slice();
  const [x] = n.splice(fra, 1);
  n.splice(til, 0, x);
  return n;
}

/**
 * Foreslår rekkefølgen på stedene: starter på det første, tar alltid nærmeste ubesøkte,
 * og retter så ut kryssende strekk (2-opt) uten å flytte startstedet.
 * Returnerer indekser i ny rekkefølge. Steder uten posisjon havner sist, i opprinnelig rekkefølge.
 */
export function foreslaRekkefolge(punkter: readonly (Position | null)[]): number[] {
  const med = punkter.flatMap((p, i) => (p ? [i] : []));
  const uten = punkter.flatMap((p, i) => (p ? [] : [i]));
  if (med.length < 3) return [...med, ...uten];
  const d = (a: number, b: number) => avstandM(punkter[a] as Position, punkter[b] as Position);

  const rest = med.slice(1);
  const vei = [med[0]];
  while (rest.length) {
    const sist = vei[vei.length - 1];
    let best = 0;
    for (let k = 1; k < rest.length; k++) if (d(sist, rest[k]) < d(sist, rest[best])) best = k;
    vei.push(rest.splice(best, 1)[0]);
  }

  // 2-opt på en åpen vei: snu stykket i..j hvis det gjør veien kortere.
  let forbedret = true;
  for (let runde = 0; forbedret && runde < 50; runde++) {
    forbedret = false;
    for (let i = 1; i < vei.length - 1; i++) {
      for (let j = i + 1; j < vei.length; j++) {
        const f = d(vei[i - 1], vei[i]);
        const e = j + 1 < vei.length ? d(vei[j], vei[j + 1]) : 0;
        const nyF = d(vei[i - 1], vei[j]);
        const nyE = j + 1 < vei.length ? d(vei[i], vei[j + 1]) : 0;
        if (nyF + nyE < f + e - 1e-6) {
          vei.splice(i, j - i + 1, ...vei.slice(i, j + 1).reverse());
          forbedret = true;
        }
      }
    }
  }
  return [...vei, ...uten];
}

/** Samlet lengde på veien gjennom stedene i denne rekkefølgen, i meter (luftlinje). */
export function lengdeIRekkefolge(punkter: readonly (Position | null)[]): number {
  const p = punkter.filter((x): x is Position => !!x);
  let sum = 0;
  for (let i = 1; i < p.length; i++) sum += avstandM(p[i - 1], p[i]);
  return sum;
}
