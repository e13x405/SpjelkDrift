// Forstår hva en frihåndsstrek i kartet betyr. Går den gjennom steder, er det stedene i den rekkefølgen. Går den langs
// en vei, er det veien. Går den rundt noe, er det en plass, eller alt som ligger inni. Rene regnestykker, uten kart.
import type { Geometry, Position } from "geojson";
import type { Veinett, Veitreff } from "../../../kart/veinett";
import type { Form } from "../../../kart/former";
import { arealM2, avstandM, lengdeM, punktIRing } from "../../../lib/geo";

type Xy = [number, number];

/** Så langt fra veien (piksler) kan streken gå og fortsatt følge den. */
const VEI_PX = 26;
/** Så nær et sted (piksler) må streken gå for å ta det med. */
const STED_PX = 15;
/** Avstanden mellom punktene som sjekkes mot veinettet. */
const STEG_PX = 14;
/** Så nær et kryss (piksler) begynner og slutter veien i selve krysset. */
const KRYSS_PX = 16;
/** En runde rundt mer enn dette er ikke en plass, men et område å hente veier i. */
const STOR_PLASS_M2 = 25_000;

export interface Veispor {
  /** Veien streken følger, fra kryss når den begynner eller slutter like ved et. */
  linje: Position[];
  /** Andelen av streken som fant en vei. */
  andel: number;
  /** Hvor langt fra veien streken gikk i snitt, i meter. */
  avvik: number;
}

interface Tilstand {
  t: Veitreff;
  kost: number;
  forrige: Tilstand | null;
  linje: Position[] | null;
}

/**
 * Følger veiene mens streken tegnes. Hvert punkt har noen mulige veier, og den rekken som ligger nærmest streken uten
 * omveier vinner. Derfor hopper den ikke inn i sidegater når hånda skjelver.
 */
export class Veifolger {
  private rekker: Tilstand[][] = [];
  private bommet = 0;
  private antall = 0;
  private sist: Position | null = null;

  constructor(
    private nett: Veinett,
    /** Meter per piksel da streken ble tegnet. */
    private mpp: number,
  ) {}

  private get maks() {
    return Math.min(70, VEI_PX * this.mpp);
  }

  leggTil(p: Position, siste = false) {
    if (this.sist && avstandM(this.sist, p) < (siste ? 2 : STEG_PX) * this.mpp) return;
    const rett = this.sist ? avstandM(this.sist, p) : 0;
    this.antall++;
    const kandidater = this.nett.kandidater(p, this.maks, 7);
    if (!kandidater.length) {
      this.bommet++;
      // Et par punkter utenfor veien er en skjelving. Flere er et hull.
      return;
    }
    this.sist = p;
    const forrige = this.rekker.at(-1);
    const slingring = this.maks / 2.5;
    const rekke = kandidater.map((t): Tilstand => {
      const naer = (t.meter / slingring) ** 2;
      if (!forrige) return { t, kost: naer, forrige: null, linje: null };
      let best: Tilstand | null = null;
      for (const f of forrige) {
        const linje = this.nett.vei(f.t, t, rett * 3 + 60);
        const omvei = linje ? Math.abs(lengdeM(linje) - avstandM(f.t.p, t.p)) / (slingring / 2) : 40;
        const kost = f.kost + naer + omvei;
        if (!best || kost < best.kost) best = { t, kost, forrige: f, linje };
      }
      return best!;
    });
    this.rekker.push(rekke);
  }

  private iKryss(start: Veitreff, slutt: Veitreff, linje: Position[]): Position[] {
    const maks = KRYSS_PX * this.mpp;
    if (lengdeM(linje) < maks * 3) return linje;
    const ende = (l: Position[], t: Veitreff): Position[] => {
      const vei = this.nett.tilKryss(t, maks);
      if (!vei) return l;
      const kryss = vei.at(-1)!;
      // Gikk streken litt forbi krysset, kortes den inn. Stoppet den litt før, går den helt fram.
      const i = l.map((p) => p.join()).lastIndexOf(kryss.join());
      return i > 0 && l.length - i < vei.length + 2 ? l.slice(0, i + 1) : [...l, ...vei.slice(1)];
    };
    return ende(ende(linje, slutt).reverse(), start).reverse();
  }

  spor(): Veispor | null {
    const slutt = this.rekker.at(-1)?.reduce((a, b) => (b.kost < a.kost ? b : a));
    if (!slutt?.forrige) return null;
    const rad: Tilstand[] = [];
    for (let s: Tilstand | null = slutt; s; s = s.forrige) rad.unshift(s);
    const deler = rad.slice(1).map((s, i) => s.linje ?? [rad[i].t.p, s.t.p]);
    return {
      linje: this.iKryss(rad[0].t, slutt.t, utenStikk(deler.flat(), 25)),
      andel: 1 - this.bommet / this.antall,
      avvik: rad.reduce((n, s) => n + s.t.meter, 0) / rad.length,
    };
  }
}

/** Fjerner korte stikk der streken går ut og rett tilbake, og punkter som ligger oppå hverandre. */
export function utenStikk(l: Position[], maks: number): Position[] {
  const ut: Position[] = [];
  const likt = (a: Position, b: Position) => Math.abs(a[0] - b[0]) < 1e-6 && Math.abs(a[1] - b[1]) < 1e-6;
  for (const p of l) {
    if (ut.length && likt(ut.at(-1)!, p)) continue;
    // …, a, b, a: b var en avstikker.
    if (ut.length >= 2 && likt(ut.at(-2)!, p) && avstandM(ut.at(-1)!, p) < maks) ut.pop();
    else ut.push(p);
  }
  return ut;
}

export interface Stedpunkt {
  id: string;
  p: Position;
  /** Er stedet allerede på ruta? */
  med: boolean;
}

export type Tolkning =
  | { slag: "steder"; id: string[]; ring: boolean }
  | { slag: "vei"; spor: Veispor; linje: Position[]; meter: number }
  | { slag: "omrade"; ring: Position[]; m2: number }
  | { slag: "veier"; ring: Position[] }
  | { slag: "fri"; linje: Position[]; meter: number }
  /** Plassen som er valgt, med ny form. `bort` er det som klippes av. */
  | { slag: "form"; key: string; navn: string; geometry: Geometry; bort: Geometry | null; m2: number }
  /** Flaten kartet viser rundt et trykk (kart/flatefinner.ts), og bare selve punktet. */
  | { slag: "flate"; form: Form; m2: number; p: Position }
  | { slag: "punkt"; p: Position };

export interface Strek {
  p: Position[];
  /** De samme punktene på skjermen. */
  xy: Xy[];
  mpp: number;
}

export const pxLengde = (l: Xy[]) => l.slice(1).reduce((n, p, i) => n + Math.hypot(p[0] - l[i][0], p[1] - l[i][1]), 0);

function pxTil(l: Xy[], p: Xy): { d: number; i: number } {
  let best = { d: Infinity, i: 0 };
  for (let i = 1; i < l.length; i++) {
    const [ax, ay] = [l[i - 1][0] - p[0], l[i - 1][1] - p[1]];
    const [vx, vy] = [l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]];
    const t = Math.max(0, Math.min(1, -(ax * vx + ay * vy) / (vx * vx + vy * vy || 1)));
    const d = Math.hypot(ax + t * vx, ay + t * vy);
    if (d < best.d) best = { d, i: i - 1 + t };
  }
  return best;
}

/** Er streken en runde rundt noe? Da er enden nær starten, og den har en bukt å romme noe i. */
export function erRunde(s: Strek): boolean {
  const l = pxLengde(s.xy);
  const [a, b] = [s.xy[0], s.xy.at(-1)!];
  if (l < 80 || Math.hypot(a[0] - b[0], a[1] - b[1]) > Math.max(26, l * 0.16)) return false;
  const px2 = arealM2(s.p) / s.mpp ** 2;
  return (4 * Math.PI * px2) / l ** 2 > 0.28;
}

/** Alle måtene streken kan forstås på. Den mest sannsynlige står først, resten er til å bytte til. */
export function tolk(s: Strek, steder: { punkt: Stedpunkt; xy: Xy }[], spor: Veispor | null): Tolkning[] {
  const meter = lengdeM(s.p);
  const ut: Tolkning[] = [];
  const vei: Tolkning | null = (() => {
    if (!spor || spor.andel < 0.6) return null;
    const { linje } = spor;
    const m = lengdeM(linje);
    return m > 5 ? { slag: "vei", spor, linje, meter: m } : null;
  })();
  const fri: Tolkning = { slag: "fri", linje: forenkle(s.p, 3 * s.mpp), meter };

  if (erRunde(s)) {
    const inni = steder.filter((x) => !x.punkt.med && punktIRing(s.p, x.punkt.p));
    const m2 = arealM2(s.p);
    const samle: Tolkning = { slag: "steder", id: inni.map((x) => x.punkt.id), ring: true };
    const ring = rettOpp(s.p, s.mpp);
    const omrade: Tolkning = { slag: "omrade", ring, m2: arealM2(ring) };
    const veier: Tolkning = { slag: "veier", ring: forenkle(s.p, 6 * s.mpp) };
    // En runde rundt kvartalet som ligger tett på veien hele tiden, er kjøring.
    const kvartal = vei?.slag === "vei" && vei.spor.andel > 0.95 && vei.spor.avvik < 8 * s.mpp && vei.meter > 150 && Math.abs(vei.meter / meter - 1) < 0.2;
    if (kvartal) ut.push(vei!);
    if (inni.length) ut.push(samle);
    ut.push(...(m2 > STOR_PLASS_M2 ? [veier, omrade] : [omrade]));
    if (vei && !kvartal) ut.push(vei);
    return ut;
  }

  const treff = steder
    .map((x) => ({ x, ...pxTil(s.xy, x.xy) }))
    .filter((t) => t.d < STED_PX && !t.x.punkt.med)
    .sort((a, b) => a.i - b.i);
  const steds: Tolkning = { slag: "steder", id: treff.map((t) => t.x.punkt.id), ring: false };
  const n = s.xy.length - 1;
  // Ett sted langs en vei er tilfeldig, med mindre streken begynner eller slutter der.
  const mentSteder = treff.length >= 2 || treff.some((t) => pxLengde(s.xy.slice(0, Math.ceil(t.i) + 1)) < 24 || (n - t.i < 1.5 || pxLengde(s.xy.slice(Math.floor(t.i))) < 24));
  if (treff.length && mentSteder) ut.push(steds);
  if (vei) ut.push(vei);
  if (treff.length && !mentSteder) ut.push(steds);
  if (!vei) ut.push(fri);
  return ut;
}

/** Færre punkter på en frihåndsstrek (Douglas-Peucker). `tol` er i meter. */
export function forenkle(l: Position[], tol: number): Position[] {
  if (l.length < 3) return l;
  const kLon = 111_320 * Math.cos((l[0][1] * Math.PI) / 180);
  const xy = l.map((p): Xy => [(p[0] - l[0][0]) * kLon, (p[1] - l[0][1]) * 110_574]);
  const behold = new Set([0, l.length - 1]);
  const stabel: [number, number][] = [[0, l.length - 1]];
  while (stabel.length) {
    const [a, b] = stabel.pop()!;
    let [best, hvor] = [tol, -1];
    for (let i = a + 1; i < b; i++) {
      const { d } = pxTil([xy[a], xy[b]], xy[i]);
      if (d > best) [best, hvor] = [d, i];
    }
    if (hvor >= 0) {
      behold.add(hvor);
      stabel.push([a, hvor], [hvor, b]);
    }
  }
  return l.filter((_, i) => behold.has(i));
}

/** Gjør en håndtegnet runde om til en ryddig plass: få hjørner, og rette vinkler der de nesten er rette. Åpen ring. */
export function rettOpp(runde: Position[], mpp: number): Position[] {
  const o = runde[0];
  const kLon = 111_320 * Math.cos((o[1] * Math.PI) / 180);
  const kLat = 110_574;
  const xy = runde.map((p): Xy => [(p[0] - o[0]) * kLon, (p[1] - o[1]) * kLat]);
  const tilbake = (l: Xy[]) => l.map(([x, y]): Position => [o[0] + x / kLon, o[1] + y / kLat]);
  // Start i punktet lengst fra midten. Der er det alltid et hjørne, mens hånda gjerne begynner midt på en side.
  const m: Xy = [xy.reduce((n, p) => n + p[0], 0) / xy.length, xy.reduce((n, p) => n + p[1], 0) / xy.length];
  const r = xy.map((p) => Math.hypot(p[0] - m[0], p[1] - m[1]));
  const start = r.indexOf(Math.max(...r));
  const rund = [...xy.slice(start), ...xy.slice(0, start)];
  const omkrets = pxLengde([...rund, rund[0]]);
  const tol = Math.max(5 * mpp, omkrets * 0.022);
  const lokal = (l: Xy[]) => forenkle(l.map(([x, y]) => [x / kLon + o[0], y / kLat + o[1]]), tol).map((p): Xy => [(p[0] - o[0]) * kLon, (p[1] - o[1]) * kLat]);
  // Del i to, så forenklingen har noe å måle mot selv om start og slutt er samme punkt.
  const fjern = rund.reduce((b, p, i) => (Math.hypot(p[0] - rund[0][0], p[1] - rund[0][1]) > Math.hypot(rund[b][0] - rund[0][0], rund[b][1] - rund[0][1]) ? i : b), 0);
  let h = [...lokal(rund.slice(0, fjern + 1)).slice(0, -1), ...lokal([...rund.slice(fjern), rund[0]]).slice(0, -1)];
  // Korte sider er avrundede hjørner. Slå dem sammen der nabosidene møtes.
  for (let i = 0; h.length > 4 && i < h.length; i++) {
    const [a, b, c, d] = [h.at(i - 1)!, h[i], h[(i + 1) % h.length], h[(i + 2) % h.length]];
    if (Math.hypot(c[0] - b[0], c[1] - b[1]) > omkrets * 0.07) continue;
    const k = kryss(a, b, c, d);
    if (!k || Math.hypot(k[0] - b[0], k[1] - b[1]) > omkrets * 0.12) continue;
    h = h.map((p, j) => (j === i ? k : p)).filter((_, j) => j !== (i + 1) % h.length);
    i = -1;
  }
  if (h.length < 3) return tilbake(lokal(rund));
  // Hovedretningen: snittet av sidene, der motsatte og vinkelrette sider teller likt.
  const sider = h.map((p, i) => {
    const q = h[(i + 1) % h.length];
    return { p, q, l: Math.hypot(q[0] - p[0], q[1] - p[1]), v: Math.atan2(q[1] - p[1], q[0] - p[0]) };
  });
  const [cx, sx] = sider.reduce(([c, s], e) => [c + e.l * Math.cos(4 * e.v), s + e.l * Math.sin(4 * e.v)], [0, 0]);
  const hoved = Math.atan2(sx, cx) / 4;
  const kvart = Math.PI / 2;
  const rette = sider.map((e) => {
    const n = Math.round((e.v - hoved) / kvart) * kvart + hoved;
    return Math.abs(e.v - n) < (11 * Math.PI) / 180 ? n : null;
  });
  if (rette.filter((v) => v !== null).length < 3) return tilbake(h);
  const linjer = sider.map((e, i) => {
    const v = rette[i] ?? e.v;
    const midt: Xy = [(e.p[0] + e.q[0]) / 2, (e.p[1] + e.q[1]) / 2];
    return [midt, [midt[0] + Math.cos(v), midt[1] + Math.sin(v)]] as [Xy, Xy];
  });
  const ny = h.map((p, i) => {
    const [f, e] = [linjer.at(i - 1)!, linjer[i]];
    const k = kryss(f[0], f[1], e[0], e[1]);
    return k && Math.hypot(k[0] - p[0], k[1] - p[1]) < omkrets * 0.12 ? k : p;
  });
  // En plass som faktisk er skjev, skal få være det.
  if (ny.some((p, i) => Math.hypot(p[0] - h[i][0], p[1] - h[i][1]) > Math.max(9 * mpp, omkrets * 0.02))) return tilbake(h);
  // Et hjørne som nå ligger midt på en rett side, trengs ikke.
  return tilbake(ny.filter((p, i) => ny.length < 5 || pxTil([ny.at(i - 1)!, ny[(i + 1) % ny.length]], p).d > omkrets * 0.015));
}

/** Der linjen gjennom a og b møter linjen gjennom c og d. */
function kryss(a: Xy, b: Xy, c: Xy, d: Xy): Xy | null {
  const [rx, ry, sx, sy] = [b[0] - a[0], b[1] - a[1], d[0] - c[0], d[1] - c[1]];
  const det = rx * sy - ry * sx;
  if (Math.abs(det) < 0.2 * Math.hypot(rx, ry) * Math.hypot(sx, sy)) return null;
  const t = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / det;
  return [a[0] + t * rx, a[1] + t * ry];
}
