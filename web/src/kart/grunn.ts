// Leser hva som ligger på bakken i Kartverkets fargekart: asfalt, bygg og resten, og strekene som er kanter mellom dem.
// Rene regnestykker over et bilde, uten kart og nettleser.

export const ASFALT = 1;
export const ANNET = 2;
export const BYGG = 3;
/** Legges til når pikselen er en strek: kantstein, mur eller vegg. */
export const STREK = 4;

/** Hvert piksel før det er ryddet. Lys grå er plasser og fortau, mørk grå er veier. En strek kan ligge oppå alt. */
const [UKLAR, LYS, MORK, HUS, LAND, SVART] = [0, 1, 2, 3, 4, 5];

function farge(r: number, g: number, b: number): number {
  const mest = Math.max(r, g, b);
  const sprik = mest - Math.min(r, g, b);
  // Offentlige bygg er blå og resten oransje. Vannet er også blått, men nesten hvitt.
  if (b - r > 60 || r - b > 110) return HUS;
  if (mest < 120 && sprik < 40) return SVART;
  if (sprik >= 26 || mest >= 246) return LAND;
  if (sprik >= 8) return UKLAR;
  return mest > 214 && mest < 236 ? LYS : mest > 134 && mest < 181 ? MORK : UKLAR;
}

/** Avstander regnes i tredels piksler (3 rett, 4 på skrå). */
export const RETT = 3;
const SKRA = 4;
const LANGT = 60_000;

/** Avstanden til nærmeste piksel der `fra` er 1. */
export function avstandTil(fra: Uint8Array, b: number, h: number): Uint16Array {
  const d = new Uint16Array(b * h);
  for (let i = 0; i < d.length; i++) d[i] = fra[i] ? 0 : LANGT;
  // Fram og tilbake over bildet. Løkkene er skrevet rett fram, for de går over mange piksler.
  for (const retning of [1, -1]) {
    const [v, o, ov, oh] = [-retning, -retning * b, -retning * (b + 1), -retning * (b - 1)];
    for (let rad = 1; rad < h - 1; rad++) {
      let i = retning > 0 ? rad * b + 1 : (h - rad) * b - 2;
      for (let n = 2; n < b; n++, i += retning) {
        let best = d[i];
        if (!best) continue;
        if (d[i + v] + RETT < best) best = d[i + v] + RETT;
        if (d[i + o] + RETT < best) best = d[i + o] + RETT;
        if (d[i + ov] + SKRA < best) best = d[i + ov] + SKRA;
        if (d[i + oh] + SKRA < best) best = d[i + oh] + SKRA;
        d[i] = best;
      }
    }
  }
  return d;
}

/** Går gjennom hver sammenhengende klump av piksler der `verdi` er likt og ikke 0. Kanten av bildet er ikke med. */
export function klumper(verdi: Uint8Array, b: number, h: number, skra: boolean, gjor: (klump: number[], verdi: number) => void) {
  const naboer = skra ? [1, -1, b, -b, b + 1, b - 1, -b + 1, -b - 1] : [1, -1, b, -b];
  const sett = new Uint8Array(b * h);
  for (let i = 0; i < sett.length; i++) if (i % b === 0 || i % b === b - 1 || i < b || i >= b * (h - 1)) sett[i] = 1;
  for (let s = 0; s < sett.length; s++) {
    const v = verdi[s];
    if (!v || sett[s]) continue;
    const klump = [s];
    sett[s] = 1;
    for (let j = 0; j < klump.length; j++)
      for (const n of naboer) {
        const i = klump[j] + n;
        if (sett[i] || verdi[i] !== v) continue;
        sett[i] = 1;
        klump.push(i);
      }
    gjor(klump, v);
  }
}

/** Navn på veier står på asfalten, og må tettes igjen. */
const TEKST_M = { [LYS]: 1.1, [MORK]: 1.8 };
const RUSK_M2 = 1.5;
/** Kortere streker enn dette (meter) er prikker, bokstaver og stier som er tegnet med prikker. */
const STREK_M = 5;

/** `rgba` er `b` × `h` piksler. Svaret har samme størrelse. Helt ute ved kanten er det ikke til å stole på. */
export function lesGrunn(rgba: ArrayLike<number>, b: number, h: number, mpp: number): Uint8Array {
  const n = b * h;
  const k = new Uint8Array(n);
  for (let i = 0; i < n; i++) k[i] = farge(rgba[i * 4], rgba[i * 4 + 1], rgba[i * 4 + 2]);
  const strek = new Uint8Array(n);
  klumper(k, b, h, true, (klump, v) => {
    if (v === SVART) {
      const x = klump.map((i) => i % b);
      const y = klump.map((i) => Math.floor(i / b));
      const lang = Math.hypot(Math.max(...x) - Math.min(...x), Math.max(...y) - Math.min(...y)) * mpp > STREK_M;
      for (const i of klump) lang ? (strek[i] = 1) : (k[i] = UKLAR);
    } else if ((v === LYS || v === MORK || v === HUS) && klump.length * mpp ** 2 < RUSK_M2) for (const i of klump) k[i] = UKLAR;
  });
  const ut = new Uint8Array(n).fill(ANNET);
  for (const hva of [LYS, MORK] as const) {
    // Voks og krymp igjen, så bokstaver og prikker lukkes. Gress og bygg blir aldri asfalt.
    const r = (TEKST_M[hva] / mpp) * RETT;
    const til = avstandTil(k.map((v) => (v === hva ? 1 : 0)), b, h);
    const inn = avstandTil(Uint8Array.from(til, (v) => (v > r ? 1 : 0)), b, h);
    for (let i = 0; i < n; i++) if (k[i] === hva || (inn[i] > r && (k[i] === UKLAR || k[i] === SVART))) ut[i] = ASFALT;
  }
  const hus = avstandTil(k.map((v) => (v === HUS ? 1 : 0)), b, h);
  // Veggen og strekene på taket hører til bygget.
  for (let i = 0; i < n; i++) if (k[i] === HUS || (hus[i] <= 2 * RETT && k[i] !== LAND && k[i] !== LYS && k[i] !== MORK)) ut[i] = BYGG;
    else if (strek[i]) ut[i] += STREK;
  return ut;
}
