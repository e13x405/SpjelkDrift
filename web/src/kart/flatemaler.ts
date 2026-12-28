// Maler flater i kartet. Man bestemmer selv hvor, med en ring eller en bred pensel, og kartet retter bare kanten.
// Flaten går aldri mer enn SLAKK_M utenfor det som er tegnet, og den slakken brukes bare for å nå helt ut til en kant.
// Rene regnestykker over et bilde, uten kart og nettleser.
import { ANNET, ASFALT, avstandTil, BYGG, klumper, RETT, STREK } from "./grunn";

/** Så smale striper (meter) mellom det malte og kanten kommer med. */
const STRIPE_M = 2;
const SLAKK_M = 1;
/** Smalere enn dette er et fortau. Ligger det i utkanten av ringen, var det ikke ment. */
const SMAL_M = 4.8;
const UTKANT_M = 6;
const RUSK_M2 = 8;
/** Er mer enn dette av ringen asfalt, gjelder den asfalten. Ellers er det grunnen selv, slik kartet ofte er på eldre plasser. */
const NOK_ASFALT = 0.35;

export type Xy = [number, number];

export class Flatemaler {
  readonly malt: Uint8Array;
  /** Det brukeren selv har ringet inn eller malt over, uansett hva kartet viser der. */
  private tegnet: Uint8Array;
  /** Det flaten mest består av. Er det asfalt, fylles den helt ut til asfaltkanten. */
  private pa = 0;

  constructor(
    /** Fra lesGrunn, eller null når kanten ikke skal feste seg til noe. */
    private grunn: Uint8Array | null,
    readonly b: number,
    readonly h: number,
    private mpp: number,
  ) {
    this.malt = new Uint8Array(b * h);
    this.tegnet = new Uint8Array(b * h);
  }

  private px = (m: number) => m / this.mpp;
  private hva = (i: number) => (this.grunn ? this.grunn[i] : ANNET);

  /** Penselen fra a til b med radius r. Den når ikke forbi en kantstein som midten av den ikke har krysset. */
  mal([ax, ay]: Xy, [bx, by]: Xy, r: number) {
    const { b, h, malt } = this;
    const [vx, vy] = [bx - ax, by - ay];
    const l2 = vx * vx + vy * vy;
    const lengde = Math.sqrt(l2);
    const inne = (i: number) => {
      const [x, y] = [(i % b) + 0.5 - ax, Math.floor(i / b) + 0.5 - ay];
      const t = l2 ? Math.max(0, Math.min(1, (x * vx + y * vy) / l2)) : 0;
      return (x - t * vx) ** 2 + (y - t * vy) ** 2 <= r * r;
    };
    for (let y = Math.max(0, Math.floor(Math.min(ay, by) - r)); y <= Math.min(h - 1, Math.max(ay, by) + r); y++)
      for (let x = Math.max(0, Math.floor(Math.min(ax, bx) - r)); x <= Math.min(b - 1, Math.max(ax, bx) + r); x++)
        if (inne(y * b + x)) this.tegnet[y * b + x] = 1;
    // Asfalt, gress og grus males likt. Bare bygg og streker i kartet stopper penselen.
    const apen = (i: number) => this.hva(i) === ASFALT || this.hva(i) === ANNET;
    const sett = new Set<number>();
    const ko: number[] = [];
    const steg = Math.max(1, Math.ceil(lengde));
    for (let j = 0; j <= steg; j++) {
      const [x, y] = [Math.floor(ax + (vx * j) / steg), Math.floor(ay + (vy * j) / steg)];
      const i = y * b + x;
      if (x < 1 || y < 1 || x > b - 2 || y > h - 2 || sett.has(i)) continue;
      if (!apen(i)) continue;
      this.pa ||= this.hva(i);
      sett.add(i);
      ko.push(i);
    }
    for (let j = 0; j < ko.length; j++) {
      malt[ko[j]] = 1;
      for (const n of [1, -1, b, -b]) {
        const i = ko[j] + n;
        const x = i % b;
        if (sett.has(i) || x < 1 || x > b - 2 || i < b || i >= b * (h - 1) || !apen(i) || !inne(i)) continue;
        sett.add(i);
        ko.push(i);
      }
    }
  }

  /** Alt innenfor ringen, uten byggene. Er det mest asfalt der, faller også gress og smale fortau i utkanten ut. */
  ring(ring: Xy[]) {
    const { b, h, malt } = this;
    const inne = fyllRing(ring, b, h);
    for (let i = 0; i < inne.length; i++) if (inne[i]) this.tegnet[i] = 1;
    if (!this.grunn) return malt.set(inne);
    let [asfalt, alt] = [0, 0];
    for (let i = 0; i < inne.length; i++) {
      const v = inne[i] ? this.hva(i) & 3 : BYGG;
      if (v !== BYGG) alt++;
      if (v === ASFALT) asfalt++;
    }
    this.pa = asfalt > NOK_ASFALT * alt ? ASFALT : ANNET;
    // Uten en tydelig asfaltflate er det bare byggene som faller ut. Alt annet man har ringet inn, er med.
    if (this.pa !== ASFALT) {
      for (let i = 0; i < inne.length; i++) if (inne[i] && (this.hva(i) & 3) !== BYGG) malt[i] = 1;
      return;
    }
    const med = inne.map((v, i) => (v && this.hva(i) === ASFALT ? 1 : 0));
    const r = this.px(SMAL_M / 2) * RETT;
    const kant = avstandTil(med.map((v) => 1 - v), b, h);
    const tilBred = avstandTil(Uint8Array.from(kant, (v) => (v > r ? 1 : 0)), b, h);
    const ytterst = avstandTil(inne.map((v) => 1 - v), b, h);
    const smal = med.map((v, i) => (v && tilBred[i] > r + 4 * RETT ? 1 : 0));
    for (let i = 0; i < med.length; i++) if (med[i] && !smal[i]) malt[i] = 1;
    const harBred = malt.includes(1);
    klumper(smal, b, h, false, (klump) => {
      let [naer, mot, rand] = [0, 0, 0];
      for (const i of klump) {
        if (ytterst[i] < this.px(UTKANT_M) * RETT) naer++;
        let [m, k] = [0, 0];
        for (const n of [1, -1, b, -b]) {
          if (!smal[i + n]) k = 1;
          if (med[i + n] && !smal[i + n]) m = 1;
        }
        mot += m;
        rand += k;
      }
      // En krok av plassen henger godt fast i resten. Et fortau gjør ikke det.
      if (!harBred || naer < klump.length / 2 || mot > rand * 0.2) for (const i of klump) malt[i] = 1;
    });
  }

  /** Fyller stripene inn mot kanten, tetter småhull og fjerner rusk. */
  ferdig() {
    const { b, h, malt } = this;
    if (this.grunn && this.pa === ASFALT) {
      const r = this.px(STRIPE_M) * RETT;
      const fri = (i: number) => this.hva(i) === this.pa;
      const til = avstandTil(malt.map((v, i) => (v || !fri(i) ? 1 : 0)), b, h);
      const apent = avstandTil(Uint8Array.from(til, (v) => (v > r ? 1 : 0)), b, h);
      let front: number[] = [];
      for (let i = 0; i < malt.length; i++) if (malt[i]) front.push(i);
      for (let n = 0; n < this.px(STRIPE_M) * 1.3 && front.length; n++) {
        const neste: number[] = [];
        for (const j of front)
          for (const d of [1, -1, b, -b]) {
            const i = j + d;
            if (malt[i] || !fri(i) || apent[i] <= r) continue;
            malt[i] = 1;
            neste.push(i);
          }
        front = neste;
      }
    }
    if (this.grunn) {
      // Selve streken hører til flaten på hver side av den.
      const strek: number[] = [];
      for (let i = 3 * b; i < malt.length - 3 * b; i++) {
        if (malt[i] || !(this.hva(i) & STREK)) continue;
        for (let n = -3; n <= 3; n++)
          if (malt[i + n] || malt[i + n * b]) {
            strek.push(i);
            break;
          }
      }
      for (const i of strek) malt[i] = 1;
    }
    if (this.grunn) {
      const utenfor = avstandTil(this.tegnet, b, h);
      const slakk = this.px(SLAKK_M) * RETT;
      for (let i = 0; i < malt.length; i++) if (utenfor[i] > slakk) malt[i] = 0;
    }
    const rusk = RUSK_M2 / this.mpp ** 2;
    klumper(malt.map((v) => 1 - v), b, h, false, (klump) => {
      if (klump.length < rusk && !klump.some((i) => this.hva(i) === BYGG)) for (const i of klump) malt[i] = 1;
    });
    klumper(malt, b, h, false, (klump) => {
      if (klump.length < rusk) for (const i of klump) malt[i] = 0;
    });
  }
}

/** 1 for hvert piksel innenfor ringen. */
function fyllRing(ring: Xy[], b: number, h: number): Uint8Array {
  const ut = new Uint8Array(b * h);
  for (let y = 0; y < h; y++) {
    const kryss: number[] = [];
    ring.forEach(([ax, ay], i) => {
      const [bx, by] = ring[(i + 1) % ring.length];
      if (ay > y + 0.5 !== by > y + 0.5) kryss.push(ax + ((y + 0.5 - ay) * (bx - ax)) / (by - ay));
    });
    kryss.sort((p, q) => p - q);
    for (let i = 0; i + 1 < kryss.length; i += 2) ut.fill(1, y * b + Math.max(0, Math.round(kryss[i])), y * b + Math.min(b, Math.max(0, Math.round(kryss[i + 1]))));
  }
  return ut;
}

/** Nærmeste kant i kartet, helst et hjørne. Null når det ikke er noen innen `rekkevidde` piksler. */
export function naermesteKant(grunn: Uint8Array, b: number, h: number, [x, y]: Xy, rekkevidde: number): Xy | null {
  let best: Xy | null = null;
  let poeng = Infinity;
  const her = (i: number) => (grunn[i] === ASFALT || grunn[i] === ANNET ? grunn[i] : 0);
  const r = Math.ceil(rekkevidde);
  for (let py = Math.max(5, Math.floor(y) - r); py <= Math.min(h - 6, y + r); py++)
    for (let px = Math.max(5, Math.floor(x) - r); px <= Math.min(b - 6, x + r); px++) {
      const i = py * b + px;
      const d = Math.hypot(px + 0.5 - x, py + 0.5 - y);
      const v = her(i);
      if (d > rekkevidde || !v || (her(i + 1) === v && her(i - 1) === v && her(i + b) === v && her(i - b) === v)) continue;
      // Langs en rett kant er halve ruten lik. I et hjørne er det mye mer eller mye mindre.
      let like = 0;
      for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) if (her(i + dy * b + dx) === v) like++;
      const s = d - 2 * rekkevidde * Math.max(0, Math.abs(like / 81 - 0.55) - 0.1);
      if (s < poeng) [poeng, best] = [s, [px + 0.5, py + 0.5]];
    }
  return best;
}
