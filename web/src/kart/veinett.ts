// Veinettet i nettleseren: finner nærmeste vei til pekeren og korteste vei mellom to punkter, uten å spørre serveren.
// Bygges av veiene fra NVDB (se useVeinett). Rene regnestykker, så streken kan følge veien mens man peker.
import type { Position } from "geojson";
import { avstandM } from "../lib/geo";

/** Et punkt på en vei: hvilken kant det ligger på, og hvor langt fra pekeren. */
export interface Veitreff {
  p: Position;
  meter: number;
  a: number;
  b: number;
}

interface Kant {
  til: number;
  meter: number;
}

// Rutene i oppslaget, omtrent 110 × 110 m.
const RUTE_LAT = 0.001;
const RUTE_LON = 0.002;
/** Punkter nærmere enn dette (ca. 10 cm) er samme kryss. */
const nokkel = (p: Position) => `${p[0].toFixed(6)},${p[1].toFixed(6)}`;

export class Veinett {
  private pos: Position[] = [];
  private naboer: Kant[][] = [];
  private finnes = new Map<string, number>();
  private ruter = new Map<string, [number, number][]>();

  private node(p: Position): number {
    const k = nokkel(p);
    let i = this.finnes.get(k);
    if (i === undefined) {
      i = this.pos.push([p[0], p[1]]) - 1;
      this.naboer.push([]);
      this.finnes.set(k, i);
    }
    return i;
  }

  leggTil(linje: Position[]) {
    for (let i = 1; i < linje.length; i++) {
      const a = this.node(linje[i - 1]);
      const b = this.node(linje[i]);
      if (a === b || this.naboer[a].some((k) => k.til === b)) continue;
      const meter = avstandM(this.pos[a], this.pos[b]);
      this.naboer[a].push({ til: b, meter });
      this.naboer[b].push({ til: a, meter });
      this.iRuter(a, b);
    }
  }

  private iRuter(a: number, b: number) {
    const [p, q] = [this.pos[a], this.pos[b]];
    const [x0, x1] = [Math.min(p[0], q[0]), Math.max(p[0], q[0])].map((v) => Math.floor(v / RUTE_LON));
    const [y0, y1] = [Math.min(p[1], q[1]), Math.max(p[1], q[1])].map((v) => Math.floor(v / RUTE_LAT));
    for (let x = x0; x <= x1; x++)
      for (let y = y0; y <= y1; y++) {
        const k = `${x},${y}`;
        const l = this.ruter.get(k);
        if (l) l.push([a, b]);
        else this.ruter.set(k, [[a, b]]);
      }
  }

  /** Nærmeste punkt på en vei, eller null når ingen er nærmere enn `maks` meter (høyst 100). */
  naermeste(p: Position, maks: number): Veitreff | null {
    const kLon = 111_320 * Math.cos((p[1] * Math.PI) / 180);
    const kLat = 110_574;
    const x = Math.floor(p[0] / RUTE_LON);
    const y = Math.floor(p[1] / RUTE_LAT);
    let best: Veitreff | null = null;
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const [a, b] of this.ruter.get(`${x + dx},${y + dy}`) ?? []) {
          const [ax, ay] = [(this.pos[a][0] - p[0]) * kLon, (this.pos[a][1] - p[1]) * kLat];
          const [bx, by] = [(this.pos[b][0] - p[0]) * kLon, (this.pos[b][1] - p[1]) * kLat];
          const [vx, vy] = [bx - ax, by - ay];
          const t = Math.max(0, Math.min(1, -(ax * vx + ay * vy) / (vx * vx + vy * vy || 1)));
          const meter = Math.hypot(ax + t * vx, ay + t * vy);
          if (meter <= maks && (!best || meter < best.meter)) best = { p: [p[0] + (ax + t * vx) / kLon, p[1] + (ay + t * vy) / kLat], meter, a, b };
        }
    return best;
  }

  /** Veiene nær et punkt, den nærmeste først. Høyst ett punkt per vei som går forbi, så et kryss gir flere. */
  kandidater(p: Position, maks: number, antall: number): Veitreff[] {
    const kLon = 111_320 * Math.cos((p[1] * Math.PI) / 180);
    const kLat = 110_574;
    const x = Math.floor(p[0] / RUTE_LON);
    const y = Math.floor(p[1] / RUTE_LAT);
    const alle: Veitreff[] = [];
    for (let dx = -1; dx <= 1; dx++)
      for (let dy = -1; dy <= 1; dy++)
        for (const [a, b] of this.ruter.get(`${x + dx},${y + dy}`) ?? []) {
          const [ax, ay] = [(this.pos[a][0] - p[0]) * kLon, (this.pos[a][1] - p[1]) * kLat];
          const [bx, by] = [(this.pos[b][0] - p[0]) * kLon, (this.pos[b][1] - p[1]) * kLat];
          const [vx, vy] = [bx - ax, by - ay];
          const t = Math.max(0, Math.min(1, -(ax * vx + ay * vy) / (vx * vx + vy * vy || 1)));
          const meter = Math.hypot(ax + t * vx, ay + t * vy);
          if (meter <= maks) alle.push({ p: [p[0] + (ax + t * vx) / kLon, p[1] + (ay + t * vy) / kLat], meter, a, b });
        }
    alle.sort((s, t) => s.meter - t.meter);
    const ut: Veitreff[] = [];
    for (const k of alle) {
      if (ut.length === antall) break;
      // Naboleddene på samme vei gir nesten samme punkt.
      if (ut.every((u) => avstandM(u.p, k.p) > Math.max(4, maks / 4))) ut.push(k);
    }
    return ut;
  }

  /** Hele veistykket et punkt ligger på, fra kryss til kryss. */
  stykke(t: Veitreff): Position[] {
    const ga = (fra: number, til: number): number[] => {
      const l = [til];
      while (this.naboer[til].length === 2 && l.length < 2000) {
        const neste = this.naboer[til].find((k) => k.til !== fra)?.til;
        if (neste === undefined || neste === t.a || neste === t.b) break;
        [fra, til] = [til, neste];
        l.push(til);
      }
      return l;
    };
    return [...ga(t.b, t.a).reverse(), ...ga(t.a, t.b)].map((n) => this.pos[n]);
  }

  /** Veien fra et punkt til det nærmeste krysset, når det er kortere dit enn `maks` meter. */
  tilKryss(t: Veitreff, maks: number): Position[] | null {
    let best: { m: number; l: Position[] } | null = null;
    for (const [fra0, til0] of [[t.a, t.b], [t.b, t.a]]) {
      let [fra, til] = [fra0, til0];
      const l = [t.p, this.pos[til]];
      let m = avstandM(t.p, this.pos[til]);
      while (m <= maks && this.naboer[til].length === 2) {
        const neste = this.naboer[til].find((k) => k.til !== fra);
        if (!neste) break;
        [fra, til] = [til, neste.til];
        l.push(this.pos[til]);
        m += neste.meter;
      }
      if (m <= maks && (!best || m < best.m)) best = { m, l };
    }
    return best?.l ?? null;
  }

  /** Korteste vei mellom to punkter på veinettet (A*), eller null når de ikke henger sammen, eller veien er over `maks` meter. */
  vei(fra: Veitreff, til: Veitreff, maks = Infinity): Position[] | null {
    if ((fra.a === til.a && fra.b === til.b) || (fra.a === til.b && fra.b === til.a)) return [fra.p, til.p];
    const kost = new Map<number, number>();
    const forrige = new Map<number, number>();
    const ferdig = new Set<number>();
    const ko = new Haug();
    const rest = (n: number) => avstandM(this.pos[n], til.p);
    for (const n of [fra.a, fra.b]) {
      const g = avstandM(fra.p, this.pos[n]);
      if (g < (kost.get(n) ?? Infinity)) {
        kost.set(n, g);
        ko.inn(n, g + rest(n));
      }
    }
    let ende = -1;
    let best = Infinity;
    for (let topp = ko.ut(); topp; topp = ko.ut()) {
      const [n, anslag] = topp;
      if (anslag >= best || anslag > maks) break;
      if (ferdig.has(n)) continue;
      ferdig.add(n);
      const g = kost.get(n)!;
      if (n === til.a || n === til.b) {
        const hele = g + avstandM(this.pos[n], til.p);
        if (hele < best) {
          best = hele;
          ende = n;
        }
      }
      for (const k of this.naboer[n]) {
        const ny = g + k.meter;
        if (ny >= (kost.get(k.til) ?? Infinity)) continue;
        kost.set(k.til, ny);
        forrige.set(k.til, n);
        ko.inn(k.til, ny + rest(k.til));
      }
    }
    if (ende < 0) return null;
    const ut: Position[] = [til.p];
    for (let n: number | undefined = ende; n !== undefined; n = forrige.get(n)) ut.push(this.pos[n]);
    ut.push(fra.p);
    return ut.reverse();
  }
}

/** Liten prioritetskø: den med lavest verdi først. */
class Haug {
  private l: [number, number][] = [];
  inn(n: number, v: number) {
    const l = this.l;
    let i = l.push([n, v]) - 1;
    while (i > 0) {
      const o = (i - 1) >> 1;
      if (l[o][1] <= l[i][1]) break;
      [l[o], l[i]] = [l[i], l[o]];
      i = o;
    }
  }
  ut(): [number, number] | undefined {
    const l = this.l;
    const topp = l[0];
    const sist = l.pop();
    if (l.length && sist) {
      l[0] = sist;
      for (let i = 0; ; ) {
        const v = 2 * i + 1;
        if (v >= l.length) break;
        const m = v + 1 < l.length && l[v + 1][1] < l[v][1] ? v + 1 : v;
        if (l[i][1] <= l[m][1]) break;
        [l[m], l[i]] = [l[i], l[m]];
        i = m;
      }
    }
    return topp;
  }
}
