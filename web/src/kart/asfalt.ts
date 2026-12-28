// Deler asfalten i Kartverkets fargekart i biter man kan ta med eller la være: plasser, veistykker mellom kryss og
// fortau. Rene regnestykker over et bilde, uten kart og nettleser.
import { forenkleLinje, omriss, ringareal, type Ring } from "./omriss";

/** Hva en piksel i fargekartet er. En strek er nøytral og kan ligge oppå asfalt; land er alt med farge. */
export const STREK = 0;
export const LYS = 1;
export const MORK = 2;
export const LAND = 3;

/** Lys grå er plasser, gangveier og smale veier. Mørk grå er bilveiene. */
export function klasseAv(r: number, g: number, b: number): number {
  const mest = Math.max(r, g, b);
  const sprik = mest - Math.min(r, g, b);
  if (sprik >= 26 || mest >= 246) return LAND;
  if (sprik >= 8) return STREK;
  return mest > 214 && mest < 236 ? LYS : mest > 160 && mest < 181 ? MORK : STREK;
}

export type Slag = "plass" | "smal" | "vei";
export interface Bit {
  slag: Slag;
  /** Ytre ring først, så hullene, i piksler. Biter som ligger inntil hverandre, har nøyaktig de samme punktene. */
  ringer: Ring[];
  /** Et punkt godt inne på biten. */
  midt: [number, number];
  /** Flere punkter inne på biten, spredt utover den. */
  punkter: [number, number][];
  /** Går biten ut av bildet? */
  kuttet: boolean;
  /** Plassen i lista til bitene som ligger inntil. */
  naboer: number[];
}

/** Avstander regnes i tredels piksler (3 rett, 4 på skrå). */
const [RETT, SKRA, LANGT] = [3, 4, 255];

/** Avstanden til nærmeste piksel der `fra` er 1. Med `navn` får hver piksel også navnet til den nærmeste. */
function avstandTil(fra: Uint8Array, b: number, h: number, navn?: Int32Array): Uint8Array {
  const d = new Uint8Array(b * h);
  for (let i = 0; i < d.length; i++) d[i] = fra[i] ? 0 : LANGT;
  // Fram og tilbake over bildet. Løkkene er skrevet rett fram, for de går over flere millioner piksler.
  for (const retning of [1, -1]) {
    const [v, o, ov, oh] = [-retning, -retning * b, -retning * (b + 1), -retning * (b - 1)];
    for (let rad = 1; rad < h - 1; rad++) {
      let i = retning > 0 ? rad * b + 1 : (h - rad) * b - 2;
      for (let n = 2; n < b; n++, i += retning) {
        const for_ = d[i];
        if (!for_) continue;
        let best = for_;
        let hvem = 0;
        if (d[i + v] + RETT < best) best = d[i + (hvem = v)] + RETT;
        if (d[i + o] + RETT < best) best = d[i + (hvem = o)] + RETT;
        if (d[i + ov] + SKRA < best) best = d[i + (hvem = ov)] + SKRA;
        if (d[i + oh] + SKRA < best) best = d[i + (hvem = oh)] + SKRA;
        if (best === for_) continue;
        d[i] = best;
        if (navn) navn[i] = navn[i + hvem];
      }
    }
  }
  return d;
}

/** 1 der svaret er ja. */
function maske(antall: number, ja: (i: number) => boolean): Uint8Array {
  const m = new Uint8Array(antall);
  for (let i = 0; i < antall; i++) if (ja(i)) m[i] = 1;
  return m;
}

/** Tetter streker, prikker og tekst som er smalere enn to ganger `r` piksler. Land blir aldri asfalt. */
function tett(klasse: Uint8Array, hva: number, b: number, h: number, r: number): Uint8Array {
  const n = klasse.length;
  const til = avstandTil(maske(n, (i) => klasse[i] === hva), b, h);
  const ut = avstandTil(maske(n, (i) => til[i] > r * RETT), b, h);
  return maske(n, (i) => klasse[i] === hva || (ut[i] > r * RETT && klasse[i] === STREK));
}

/** Gir hver sammenhengende klump med samme verdi over 0 et nummer. Gir antallet og størrelsen på hver. */
function klumper(med: Uint8Array, navn: Int32Array, b: number, skra: boolean): number[] {
  const naboer = skra ? [1, -1, b, -b, b + 1, b - 1, -b + 1, -b - 1] : [1, -1, b, -b];
  const antall = [0];
  const ko = new Int32Array(navn.length);
  let topp = 0;
  for (let s = 0; s < navn.length; s++) {
    if (!med[s] || navn[s]) continue;
    const n = antall.length;
    navn[s] = n;
    ko[topp++] = s;
    const verdi = med[s];
    let k = 0;
    while (topp) {
      const i = ko[--topp];
      k++;
      for (const v of naboer)
        if (med[i + v] === verdi && !navn[i + v]) {
          navn[i + v] = n;
          ko[topp++] = i + v;
        }
    }
    antall.push(k);
  }
  return antall;
}

/** Midtlinja i smale flater (Zhang og Suen). */
function skjelett(flate: Uint8Array, b: number): Uint8Array {
  const s = flate.slice();
  let igjen = 0;
  for (let i = 0; i < s.length; i++) igjen += s[i];
  const ko = new Int32Array(igjen);
  igjen = 0;
  for (let i = 0; i < s.length; i++) if (s[i]) ko[igjen++] = i;
  const bort = new Int32Array(igjen);
  for (let endret = true; endret; ) {
    endret = false;
    for (let steg = 0; steg < 2; steg++) {
      let antallBort = 0;
      for (let j = 0; j < igjen; j++) {
        const i = ko[j];
        const [n, no, o, so] = [s[i - b], s[i - b + 1], s[i + 1], s[i + b + 1]];
        const [r, sv, v, nv] = [s[i + b], s[i + b - 1], s[i - 1], s[i - b - 1]];
        const antall = n + no + o + so + r + sv + v + nv;
        if (antall < 2 || antall > 6) continue;
        if (steg ? n && v && (o || r) : o && r && (n || v)) continue;
        const skifter = (no & ~n) + (o & ~no) + (so & ~o) + (r & ~so) + (sv & ~r) + (v & ~sv) + (nv & ~v) + (n & ~nv);
        if (skifter === 1) bort[antallBort++] = i;
      }
      for (let j = 0; j < antallBort; j++) s[bort[j]] = 0;
      if (!antallBort) continue;
      endret = true;
      let til = 0;
      for (let j = 0; j < igjen; j++) if (s[ko[j]]) ko[til++] = ko[j];
      igjen = til;
    }
  }
  return s;
}

/** Lar navnene flyte utover til alt som er med, like fort fra alle. */
function flyt(navn: Int32Array, med: Uint8Array, b: number, maks = Infinity) {
  let ko: number[] = [];
  const naboer = [1, -1, b, -b];
  const ledig = (i: number) => med[i] && !navn[i];
  for (let i = b; i < navn.length - b; i++) if (navn[i] && (ledig(i + 1) || ledig(i - 1) || ledig(i + b) || ledig(i - b))) ko.push(i);
  for (let runde = 0; ko.length && runde < maks; runde++) {
    const neste: number[] = [];
    for (const i of ko)
      for (const v of naboer)
        if (ledig(i + v)) {
          navn[i + v] = navn[i];
          neste.push(i + v);
        }
    ko = neste;
  }
}

/** Smalere enn dette (meter) er fortau eller stikkvei, bredere er en plass. Bilveier er sjelden bredere enn 12 m. */
const BRED_M = { [LYS]: 5.4, [MORK]: 12 };
/** Kortere veistubber enn dette (meter) hører til naboen. */
const STUBB_M = { [LYS]: 4, [MORK]: 14 };
/** Navn på veier står på asfalten i mørke bokstaver. */
const TEKST_M = { [LYS]: 1.1, [MORK]: 1.8 };
const RUSK_M2 = 1.5;
const MINSTE_KJERNE_M2 = 12;
const MINSTE_BIT_M2 = 8;
const MINSTE_HULL_M2 = 3;
const SLINGRING_M = 0.3;
const RUTE_M = 8;

export function delIBiter(klasse: Uint8Array, b: number, h: number, mpp: number): Bit[] {
  const alle = b * h;
  const navn = new Int32Array(alle);
  const slag: Slag[] = ["plass"];
  // Kanten av bildet er tom, så ingen naboer ligger utenfor.
  const k = klasse.slice();
  for (let i = 0; i < alle; i++) if (i % b < 3 || i % b > b - 4 || i < 3 * b || i >= (h - 3) * b) k[i] = LAND;
  // Rusk etter bokstaver, prikker og utjevnede streker regnes som strek, så det tettes igjen.
  const nr = new Int32Array(alle);
  const antall = klumper(k, nr, b, false);
  for (let i = 0; i < alle; i++) if (nr[i] && antall[nr[i]] * mpp ** 2 < RUSK_M2) k[i] = STREK;
  for (const hva of [LYS, MORK] as const) {
    const flate = tett(k, hva, b, h, TEKST_M[hva] / mpp);
    for (let i = 0; i < alle; i++) if (navn[i]) flate[i] = 0;
    // Det brede er plasser. Det som ligger utenfor dem, er veier og fortau.
    const r = (BRED_M[hva] / 2 / mpp) * RETT;
    const inn = avstandTil(maske(alle, (i) => !flate[i]), b, h);
    const kjerne = new Int32Array(alle);
    const stor = klumper(maske(alle, (i) => inn[i] > r), kjerne, b, false);
    for (let i = 0; i < alle; i++) if (kjerne[i] && stor[kjerne[i]] * mpp ** 2 < MINSTE_KJERNE_M2) kjerne[i] = 0;
    const til = avstandTil(maske(alle, (i) => kjerne[i] > 0), b, h, kjerne);
    const her = new Int32Array(alle);
    const for_ = slag.length - 1;
    for (const _ of stor.slice(1)) slag.push(hva === MORK ? "vei" : "plass");
    const smal = maske(alle, (i) => flate[i] === 1 && !(kjerne[i] && til[i] <= r + RETT));
    for (let i = 0; i < alle; i++) if (flate[i] && !smal[i]) her[i] = for_ + kjerne[i];
    // Veiene deles i kryssene, der midtlinja får flere enn to armer.
    const midt = skjelett(smal, b);
    const arm = midt.slice();
    const rundt = [-b, -b + 1, 1, b + 1, b, b - 1, -1, -b - 1];
    for (let i = 0; i < alle; i++) {
      if (!midt[i] || rundt.filter((v, n) => !midt[i + v] && midt[i + rundt[(n + 1) & 7]]).length < 3) continue;
      for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) arm[i + y * b + x] = 0;
    }
    const armer = new Int32Array(alle);
    const lengde = klumper(arm, armer, b, true);
    const nye = lengde.map((n, i) => (i && n * mpp >= STUBB_M[hva] ? slag.push(hva === MORK ? "vei" : "smal") - 1 : 0));
    for (let i = 0; i < alle; i++) if (armer[i] && nye[armer[i]]) her[i] = nye[armer[i]];
    flyt(her, smal, b);
    flyt(her, flate, b);
    for (let i = 0; i < alle; i++) if (her[i]) navn[i] = her[i];
  }
  // Streken mellom to biter deles, så de ligger helt inntil hverandre.
  flyt(navn, maske(alle, (i) => k[i] !== LAND), b, 1);
  return tilBiter(navn, slag, b, h, mpp);
}

function tilBiter(navn: Int32Array, slag: Slag[], b: number, h: number, mpp: number): Bit[] {
  const areal = new Array<number>(slag.length).fill(0);
  const midt: { d: number; i: number }[] = slag.map(() => ({ d: -1, i: 0 }));
  for (const n of navn) areal[n]++;
  for (let i = 0; i < navn.length; i++) if (areal[navn[i]] * mpp ** 2 < MINSTE_BIT_M2) navn[i] = 0;
  const inn = avstandTil(maske(navn.length, (i) => !navn[i] || navn[i] !== navn[i + 1] || navn[i] !== navn[i + b]), b, h);
  const naboer = slag.map(() => new Set<number>());
  for (let i = 0; i < navn.length - b; i++) {
    const n = navn[i];
    if (!n) continue;
    if (inn[i] > midt[n].d) midt[n] = { d: inn[i], i };
    for (const m of [navn[i + 1], navn[i + b]])
      if (m && m !== n) {
        naboer[n].add(m);
        naboer[m].add(n);
      }
  }
  // Det beste punktet i hver rute, for hver bit som er innom den.
  const spredt = slag.map(() => new Map<number, number>());
  const kuttet = slag.map(() => false);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < b; x++, i++) {
      const n = navn[i];
      if (!n) continue;
      if (x < 6 || y < 6 || x > b - 7 || y > h - 7) kuttet[n] = true;
      if (inn[i] < midt[n].d * 0.6) continue;
      const rute = Math.floor((y * mpp) / RUTE_M) * 10_000 + Math.floor((x * mpp) / RUTE_M);
      const for_ = spredt[n].get(rute);
      if (for_ === undefined || inn[i] > inn[for_]) spredt[n].set(rute, i);
    }
  const punkt = (i: number): [number, number] => [(i % b) + 0.5, Math.floor(i / b) + 0.5];
  const ringer: { r: Ring; a: number }[][] = slag.map(() => []);
  for (const { n, ring } of omriss(navn, b, h)) {
    // Kanten mot hver nabo forenkles for seg, alltid fra samme ende. Da blir den lik hos begge.
    const a = ringareal(ring.map((p) => p.slice(0, 2) as [number, number]));
    if (a < 0 && -a * mpp ** 2 < MINSTE_HULL_M2 && ring.every((p) => !p[2])) continue;
    const skift = ring.flatMap((p, i) => (p[2] !== ring[(i + ring.length - 1) % ring.length][2] ? [i] : []));
    const forst = ring.reduce((f, p, i) => (p[1] < ring[f][1] || (p[1] === ring[f][1] && p[0] < ring[f][0]) ? i : f), 0);
    const kutt = skift.length ? skift : [forst];
    const ny = kutt.flatMap((fra, k) => {
      const til = kutt[(k + 1) % kutt.length];
      const lengde = (til - fra + ring.length) % ring.length || ring.length;
      const bue = Array.from({ length: lengde + 1 }, (_, i) => ring[(fra + i) % ring.length].slice(0, 2) as [number, number]);
      const [f, s] = [bue[0], bue[bue.length - 1]];
      const snu = f[1] === s[1] && f[0] === s[0] ? a < 0 : f[1] > s[1] || (f[1] === s[1] && f[0] > s[0]);
      const l = forenkleLinje(snu ? bue.reverse() : bue, SLINGRING_M / mpp);
      return (snu ? l.reverse() : l).slice(0, -1);
    });
    if (ny.length >= 3) ringer[n].push({ r: ny, a });
  }
  const brukt = slag.map((_, n) => (n && ringer[n].some((r) => r.a > 0) ? 1 : 0));
  let teller = 0;
  const plass = brukt.map((x) => (x ? teller++ : -1));
  return slag.flatMap((s, n) =>
    plass[n] < 0
      ? []
      : [{
          slag: s,
          ringer: ringer[n].sort((p, q) => q.a - p.a).filter((r, i) => !i || r.a < 0).map((r) => r.r),
          midt: punkt(midt[n].i),
          punkter: [...spredt[n].values()].map(punkt),
          kuttet: kuttet[n],
          naboer: [...naboer[n]].map((m) => plass[m]).filter((m) => m >= 0),
        }],
  );
}
