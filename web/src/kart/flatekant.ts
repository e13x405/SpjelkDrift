// Finner flaten rundt et punkt i Kartverkets gråtonekart: en parkeringsplass fram til bygg, vei og kantstein, med øyene
// klippet ut. Rene regnestykker over et bilde, uten kart og nettleser.

import { forenkleLinje, omriss, ringareal, type Ring } from "./omriss";

/** Mørkere enn dette er bygg, vei eller strek. Lysere enn HVIT er vann og trafikkøyer. */
const GRA = 203;
const HVIT = 250;
/** En tynn strek må være så mørk for å være en kant. Høydekurver og tomtegrenser er lysere. */
const SVART = 150;
/** Avstander regnes i tredels piksler (3 rett, 4 på skrå). */
const RETT = 3;
const SKRA = 4;

export interface Kantbilde {
  b: number;
  h: number;
  /** 1 der det er åpen flate. */
  fri: Uint8Array;
  /** Avstanden til nærmeste kant, i tredels piksler. */
  avstand: Uint8Array;
}

/** Lar bildet vokse med to piksler til alle kanter. Bildet er 0 og 1, og `av` snur det, så det krymper i stedet. */
function voks(inn: Uint8Array, b: number, h: number, av: 0 | 1 = 0): Uint8Array {
  const mellom = new Uint8Array(inn.length);
  const ut = new Uint8Array(inn.length);
  for (let y = 0; y < h; y++)
    for (let x = 2, i = y * b + 2; x < b - 2; x++, i++)
      mellom[i] = (inn[i - 2] ^ av) | (inn[i - 1] ^ av) | (inn[i] ^ av) | (inn[i + 1] ^ av) | (inn[i + 2] ^ av);
  for (let i = 2 * b; i < inn.length - 2 * b; i++) ut[i] = (mellom[i - 2 * b] | mellom[i - b] | mellom[i] | mellom[i + b] | mellom[i + 2 * b]) ^ av;
  return ut;
}

/** En prikk er mindre enn dette (piksler) og henger ikke sammen med noe. Stier og lyktestolper er prikker, og stopper ikke fyllet. */
const PRIKK = 40;

function glemPrikker(mork: Uint8Array, b: number, h: number) {
  const sett = new Uint8Array(mork.length);
  for (let s = b + 1; s < (h - 1) * b - 1; s++) {
    if (!mork[s] || sett[s]) continue;
    const klump = [s];
    sett[s] = 1;
    for (let j = 0; j < klump.length; j++)
      for (const v of [1, -1, b, -b, b + 1, b - 1, -b + 1, -b - 1]) {
        const i = klump[j] + v;
        if (!mork[i] || sett[i]) continue;
        sett[i] = 1;
        klump.push(i);
      }
    if (klump.length < PRIKK) for (const i of klump) mork[i] = 0;
  }
}

export function lesKanter(gra: Uint8Array, b: number, h: number): Kantbilde {
  const fylt = gra.map((v) => (v < GRA || v >= HVIT ? 1 : 0));
  // Flater overlever at kanten skrelles av, tynne streker gjør ikke.
  const flater = voks(voks(fylt, b, h, 1), b, h);
  const mork = gra.map((v) => (v < SVART ? 1 : 0));
  glemPrikker(mork, b, h);
  const fri = flater.map((v, i) => (v || mork[i] ? 0 : 1));
  const avstand = new Uint8Array(fri.length);
  const legg = (i: number, fra: number, m: number) => {
    const v = avstand[fra] + m;
    if (v < avstand[i]) avstand[i] = v;
  };
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < b; x++, i++) {
      if (!fri[i]) continue;
      avstand[i] = 250;
      if (x) legg(i, i - 1, RETT);
      if (y) legg(i, i - b, RETT);
      if (x && y) legg(i, i - b - 1, SKRA);
      if (y && x < b - 1) legg(i, i - b + 1, SKRA);
    }
  for (let y = h - 1, i = fri.length - 1; y >= 0; y--)
    for (let x = b - 1; x >= 0; x--, i--) {
      if (!fri[i]) continue;
      if (x < b - 1) legg(i, i + 1, RETT);
      if (y < h - 1) legg(i, i + b, RETT);
      if (x < b - 1 && y < h - 1) legg(i, i + b + 1, SKRA);
      if (y < h - 1 && x) legg(i, i + b - 1, SKRA);
    }
  return { b, h, fri, avstand };
}

/** «stor» betyr at flaten går ut av bildet eller er større enn `maks` piksler. */
export type Fylt = { ytre: Ring; oyer: Ring[] } | "stor" | null;

/**
 * Fyller flaten rundt (x, y). `smalest` er halve bredden (piksler) på åpningen fyllet slipper gjennom, så det ikke renner
 * ut gjennom et hull i kantstreken. Ringene er i piksler og forenklet til `slingring`.
 */
export function fyllFlate(k: Kantbilde, x: number, y: number, m: { smalest: number; maks: number; slingring: number; minsteOy: number }): Fylt {
  const { b, h, fri, avstand } = k;
  const fra = y * b + x;
  if (!fri[fra]) return null;
  const grense = m.smalest * RETT;
  const ko = new Int32Array(b * h);
  const naboer = [1, -1, b, -b];

  // Trykket kan være like ved en kant. Da begynner fyllet på det nærmeste stedet som er bredt nok.
  let start = -1;
  if (avstand[fra] > grense) start = fra;
  else {
    const sett = new Set([fra]);
    for (const i of sett) {
      if (avstand[i] > grense) {
        start = i;
        break;
      }
      if (sett.size > 60 * m.smalest * m.smalest) break;
      for (const n of naboer) if (fri[i + n]) sett.add(i + n);
    }
  }
  if (start < 0) return null;

  const med = new Uint8Array(b * h);
  let [les, skriv] = [0, 0];
  ko[skriv++] = start;
  med[start] = 1;
  while (les < skriv) {
    const i = ko[les++];
    const kx = i % b;
    if (kx < 3 || kx > b - 4 || i < 3 * b || i >= (h - 3) * b || skriv > m.maks) return "stor";
    for (const n of naboer)
      if (!med[i + n] && avstand[i + n] > grense) {
        med[i + n] = 1;
        ko[skriv++] = i + n;
      }
  }
  // Voks tilbake helt ut til kanten, annenhver gang på skrå, så hjørnene kommer med.
  let fraKo = 0;
  for (let runde = 0; runde <= Math.ceil(m.smalest); runde++) {
    const til = skriv;
    for (let j = fraKo; j < til; j++) {
      const i = ko[j];
      for (const n of runde % 2 ? [...naboer, b + 1, b - 1, -b + 1, -b - 1] : naboer)
        if (fri[i + n] && !med[i + n]) {
          med[i + n] = 1;
          ko[skriv++] = i + n;
        }
    }
    fraKo = til;
  }
  // Resten trenger bare å regnes ut i ruten rundt flaten.
  let [x0, y0, x1, y1] = [b, h, 0, 0];
  for (let j = 0; j < skriv; j++) {
    const [px, py] = [ko[j] % b, Math.floor(ko[j] / b)];
    [x0, y0, x1, y1] = [Math.min(x0, px), Math.min(y0, py), Math.max(x1, px), Math.max(y1, py)];
  }
  [x0, y0] = [x0 - 6, y0 - 6];
  const [ub, uh] = [x1 - x0 + 7, y1 - y0 + 7];
  const utsnitt = new Uint8Array(ub * uh);
  /** Åpent, men ikke nådd: inni en øy, eller en krok som er for smal. */
  const innestengt = new Uint8Array(ub * uh);
  for (let v = 0, i = 0; v < uh; v++)
    for (let u = 0; u < ub; u++, i++) {
      const [px, py] = [x0 + u, y0 + v];
      if (px < 0 || py < 0 || px >= b || py >= h) continue;
      const j = py * b + px;
      utsnitt[i] = med[j];
      innestengt[i] = fri[j] && !med[j] ? 1 : 0;
    }
  // Smale streker uten noe inni er oppmerking, og tettes igjen. Kantstein rundt en øy blir stående.
  const tett = voks(voks(utsnitt, ub, uh), ub, uh, 1);
  const vern = voks(innestengt, ub, uh);
  for (let i = 0; i < tett.length; i++) if (vern[i] && !utsnitt[i]) tett[i] = 0;

  const ringer = omriss(tett, ub, uh).map(({ ring }) => {
    const r = ring.map(([u, v]): [number, number] => [u + x0, v + y0]);
    return { r, a: ringareal(r) };
  });
  const ytre = ringer.reduce((s, r) => (r.a > s.a ? r : s), { r: [] as Ring, a: 0 });
  if (!ytre.a) return null;
  return {
    ytre: forenkleRing(ytre.r, m.slingring),
    oyer: ringer.filter((r) => -r.a >= m.minsteOy).map((r) => forenkleRing(r.r, m.slingring)).filter((r) => r.length >= 3),
  };
}

/** Færre punkter i en ring. Den begynner i punktet lengst fra det første, så det ikke blir stående en tilfeldig knekk. */
function forenkleRing(r: Ring, tol: number): Ring {
  const a = r.reduce((s, q, i) => (Math.hypot(q[0] - r[0][0], q[1] - r[0][1]) > Math.hypot(r[s][0] - r[0][0], r[s][1] - r[0][1]) ? i : s), 0);
  return forenkleLinje([...r.slice(a), ...r.slice(0, a + 1)], tol).slice(0, -1);
}

/** Kanten nær et trykk, helst et hjørne. Null når det ikke er noen kant innen `rekkevidde` piksler. */
export function festTilKant(k: Kantbilde, x: number, y: number, rekkevidde: number): [number, number] | null {
  let best: [number, number] | null = null;
  let poeng = Infinity;
  const r = Math.ceil(rekkevidde);
  for (let py = Math.max(5, y - r); py <= Math.min(k.h - 6, y + r); py++)
    for (let px = Math.max(5, x - r); px <= Math.min(k.b - 6, x + r); px++) {
      const i = py * k.b + px;
      const d = Math.hypot(px - x, py - y);
      if (d > rekkevidde || !k.fri[i] || k.avstand[i] > SKRA) continue;
      // Langs en rett kant er halve ruten åpen. I et hjørne er det mye mer eller mye mindre.
      let apent = 0;
      for (let v = -4; v <= 4; v++) for (let u = -4; u <= 4; u++) apent += k.fri[i + v * k.b + u];
      const s = d - 2 * rekkevidde * Math.max(0, Math.abs(apent / 81 - 0.55) - 0.1);
      if (s < poeng) [poeng, best] = [s, [px + 0.5, py + 0.5]];
    }
  return best;
}
