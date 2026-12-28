// Deler et område med korte kutt. Et kutt gjelder bare der det er satt: fra kant til kant rundt punktene, ikke
// tvers over hele plassen. Bitene det gir, fordeles mellom stedet og den nye delen.
import type { Geometry, Position } from "geojson";
import polygonClipping, { type MultiPolygon, type Polygon } from "polygon-clipping";
import { formerAv, geometriAvFormer, type Form } from "./former";
import { arealM2 } from "../lib/geo";

/** Så bredt er selve kuttet, til hver side. Det merkes ikke. */
const KNIV_M = 0.005;
/** Så langt går kuttet forbi punktene uansett, så et trykk rett ved kanten er nok. */
const SLARK_M = 1.5;
/** Biter og hull mindre enn dette er rusk etter regningen. */
const RUSK_M2 = 6;

type XY = [number, number];

/** Regner i meter rundt et punkt på området. */
function iMeter([lon0, lat0]: Position) {
  const kx = 111_320 * Math.cos((lat0 * Math.PI) / 180);
  const ky = 110_540;
  return {
    til: ([lon, lat]: Position): XY => [(lon - lon0) * kx, (lat - lat0) * ky],
    fra: ([x, y]: Position): XY => [lon0 + x / kx, lat0 + y / ky],
  };
}

const flater = (g: Geometry): Position[][][] => (g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : []);
const avstand = (a: Position, b: Position) => Math.hypot(a[0] - b[0], a[1] - b[1]);

/** Hvor langt det er langs strålen fra `p` i retningen `r` til den treffer strekningen a–b, eller null. */
function treff(p: XY, r: XY, a: Position, b: Position): number | null {
  const s = [b[0] - a[0], b[1] - a[1]];
  const n = r[0] * s[1] - r[1] * s[0];
  if (Math.abs(n) < 1e-9) return null;
  const t = ((a[0] - p[0]) * s[1] - (a[1] - p[1]) * s[0]) / n;
  const u = ((a[0] - p[0]) * r[1] - (a[1] - p[1]) * r[0]) / n;
  return t >= 0 && u >= 0 && u <= 1 ? t : null;
}

/** Om punktet ligger inne i flaten, og ikke på en øy. */
function inne(flate: Position[][][], [x, y]: XY): boolean {
  let n = 0;
  for (const ring of flate.flat()) {
    for (let i = 0; i + 1 < ring.length; i++) {
      const [x1, y1] = ring[i];
      const [x2, y2] = ring[i + 1];
      if (y1 > y !== y2 > y && x < x1 + ((y - y1) / (y2 - y1)) * (x2 - x1)) n++;
    }
  }
  return n % 2 === 1;
}

/** Flytter enden av et kutt ut: til nærmeste kant når den står inne på plassen, ellers bare litt. */
function forleng(flate: Position[][][], nest: XY, ende: XY): XY {
  const l = avstand(nest, ende);
  if (l < 0.01) return ende;
  const r: XY = [(ende[0] - nest[0]) / l, (ende[1] - nest[1]) / l];
  let ut = SLARK_M;
  if (inne(flate, ende)) {
    let forste = Infinity;
    for (const ring of flate.flat()) {
      for (let i = 0; i + 1 < ring.length; i++) {
        const t = treff(ende, r, ring[i], ring[i + 1]);
        if (t !== null && t < forste) forste = t;
      }
    }
    if (forste < Infinity) ut = forste + 0.1;
  }
  return [ende[0] + r[0] * ut, ende[1] + r[1] * ut];
}

/** Avstanden fra et punkt til en strekning. */
function tilStrek(p: Position, a: Position, b: Position): number {
  const [dx, dy] = [b[0] - a[0], b[1] - a[1]];
  const t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy || 1)));
  return avstand(p, [a[0] + t * dx, a[1] + t * dy]);
}

export interface Oppdeling {
  biter: Form[];
  /** Forslaget: den største biten blir stående, og de andre som kuttene rører, blir den nye delen. */
  forslag: boolean[];
  /** Kuttene slik de faktisk går. */
  streker: Position[][];
}

export function delOpp(g: Geometry, kutt: Position[][]): Oppdeling {
  const forste = flater(g)[0]?.[0]?.[0];
  if (!forste) return { biter: [], forslag: [], streker: [] };
  const m = iMeter(forste);
  const flate = flater(g).map((f) => f.map((ring) => ring.map(m.til)));
  const streker = kutt.flatMap((k) => {
    // To trykk på samme sted gir ingen retning.
    const p = k.map(m.til).filter((q, i, alle) => i === 0 || avstand(q, alle[i - 1]) > 0.3);
    if (p.length < 2) return [];
    const siste = p.length - 1;
    return [[forleng(flate, p[1], p[0]), ...p.slice(1, -1), forleng(flate, p[siste - 1], p[siste])]];
  });
  const kniver = streker.flatMap((s) =>
    s.slice(1).map((b, i): Polygon => {
      const a = s[i];
      const l = avstand(a, b) || 1;
      const [ux, uy] = [((b[0] - a[0]) / l) * KNIV_M, ((b[1] - a[1]) / l) * KNIV_M];
      return [[[a[0] - ux - uy, a[1] - uy + ux], [b[0] + ux - uy, b[1] + uy + ux], [b[0] + ux + uy, b[1] + uy - ux], [a[0] - ux + uy, a[1] - uy - ux], [a[0] - ux - uy, a[1] - uy + ux]]];
    }),
  );
  let delt = flate as MultiPolygon;
  if (kniver.length) {
    try {
      delt = polygonClipping.difference(delt, ...kniver);
    } catch {
      // Går regningen galt, står plassen udelt.
    }
  }
  const iBiter = delt.filter((f) => arealM2(f[0].map(m.fra)) >= RUSK_M2);
  const areal = iBiter.map((f) => arealM2(f[0].map(m.fra)) - f.slice(1).reduce((s, o) => s + arealM2(o.map(m.fra)), 0));
  const storst = areal.indexOf(Math.max(...areal));
  const rort = (f: Polygon) => f[0].some((p) => streker.some((s) => s.slice(1).some((b, i) => tilStrek(p, s[i], b) < 0.05)));
  return {
    biter: iBiter.map((f) => formerAv({ type: "Polygon", coordinates: f.map((r) => r.map(m.fra)) })[0]),
    forslag: iBiter.map((f, i) => i !== storst && rort(f)),
    streker: streker.map((s) => s.map(m.fra)),
  };
}

function rydd(flate: MultiPolygon, m: ReturnType<typeof iMeter>): Geometry | null {
  const former = formerAv({ type: "MultiPolygon", coordinates: flate.map((f) => f.map((r) => r.map(m.fra))) })
    .map(([ytre, ...oyer]): Form => [ytre, ...oyer.filter((o) => arealM2(o) >= RUSK_M2)])
    .filter(([ytre]) => arealM2(ytre) >= RUSK_M2);
  return former.length ? geometriAvFormer(former) : null;
}

/** Plassen i to etter hvilke biter som er nye. Null når alt havner på samme side. */
export function fordel(g: Geometry, biter: Form[], ny: boolean[]): { beholdes: Geometry; ny: Geometry } | null {
  const nye = biter.filter((_, i) => ny[i]);
  const forste = flater(g)[0]?.[0]?.[0];
  if (!forste || !nye.length || nye.length === biter.length) return null;
  const m = iMeter(forste);
  const flate = (x: Geometry) => flater(x).map((f) => f.map((r) => r.map(m.til))) as MultiPolygon;
  try {
    const delNy = flate(geometriAvFormer(nye));
    // Resten er alt det andre, så delene ligger kant i kant.
    const a = rydd(polygonClipping.difference(flate(g), delNy), m);
    const b = rydd(delNy, m);
    return a && b ? { beholdes: a, ny: b } : null;
  } catch {
    return null;
  }
}

/** Et punkt inne i biten, til merkelappen: midt på det bredeste stykket av en linje tvers over. */
export function punktI(form: Form): Position {
  const lat = form[0].map((p) => p[1]);
  const topp = Math.max(...lat);
  const bunn = Math.min(...lat);
  let best: { bredde: number; p: Position } = { bredde: -1, p: form[0][0] };
  for (const andel of [0.5, 0.35, 0.65, 0.2, 0.8]) {
    const y = bunn + (topp - bunn) * andel;
    const x = form
      .flatMap((r) => r.flatMap((a, i) => {
        const b = r[(i + 1) % r.length];
        return a[1] > y !== b[1] > y ? [a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0])] : [];
      }))
      .sort((a, b) => a - b);
    for (let i = 0; i + 1 < x.length; i += 2) {
      // Midten foretrekkes når bredden er omtrent lik.
      if (x[i + 1] - x[i] > best.bredde * 1.5) best = { bredde: x[i + 1] - x[i], p: [(x[i] + x[i + 1]) / 2, y] };
    }
  }
  return best.p;
}
